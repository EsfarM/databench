/// <reference lib="webworker" />

import { PGlite } from '@electric-sql/pglite';
import {
  analyzeExplainJson,
  type AnalyzedPlan,
  type RawExplainEnvelope,
} from '../plan-diff/planAnalyzer';
import type {
  BenchmarkComparison,
  BenchmarkResponse,
  EquivalenceResult,
  IterationTiming,
  PlannerSettings,
  QueryBenchmarkMetrics,
} from '../../types/databench';
import { qualifyTableName, quoteIdent, quoteQualified } from './dataSynthesizer';
import { sha256Hex } from './sha256';
import type {
  SandboxBenchmarkRequest,
  SandboxCheckConstraint,
  SandboxColumn,
  SandboxForeignKey,
  SandboxForeignKeyGroup,
  SandboxIndex,
  SandboxSchemaSnapshot,
  SandboxTable,
  SynthesizeExecutionPlan,
  SynthesizeResult,
  TableSynthStats,
  WorkerAction,
  WorkerRpcRequest,
  WorkerRpcResponse,
} from './types';

const ALLOWED_PLANNER_KEYS: readonly (keyof PlannerSettings)[] = [
  'enable_seqscan',
  'enable_indexscan',
  'enable_bitmapscan',
  'enable_hashjoin',
  'enable_mergejoin',
  'enable_nestloop',
];

const MAX_FINGERPRINT_ROWS = 5000;
const MAX_FINGERPRINT_ROW_BYTES = 16_384;
const MAX_FINGERPRINT_TOTAL_BYTES = 16 * 1024 * 1024;
const SAMPLE_PREVIEW_LIMIT = 20;

let db: PGlite | null = null;
let dbInitPromise: Promise<PGlite> | null = null;
let cachedPostgresVersion = 'PostgreSQL (PGlite WASM)';

// Strict FIFO queue serializing every worker message against PGlite's single connection
let requestQueue: Promise<void> = Promise.resolve();

async function ensureDb(): Promise<PGlite> {
  if (db) {
    return db;
  }
  if (!dbInitPromise) {
    dbInitPromise = (async () => {
      const instance = await PGlite.create();
      const ver = await instance.query<{ version: string }>(
        'SELECT version() AS version;'
      );
      const raw = ver.rows[0]?.version ?? 'PostgreSQL (PGlite WASM)';
      const shortMatch = raw.match(/PostgreSQL\s+[\d.]+/i);
      cachedPostgresVersion = shortMatch ? `${shortMatch[0]} (PGlite WASM)` : raw;
      db = instance;
      return instance;
    })().catch((err) => {
      dbInitPromise = null;
      throw err;
    });
  }
  return dbInitPromise;
}

function round(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

async function sha256HexPrefix(lines: string[]): Promise<string> {
  const payload = lines.length > 0 ? `${lines.join('\n')}\n` : '';
  const hex = await sha256Hex(payload);
  return hex.slice(0, 16);
}

function hasTopLevelOrderBy(sql: string): boolean {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (inSingle) {
      if (ch === "'" && sql[i + 1] === "'") {
        i += 1;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === '"' && sql[i + 1] === '"') {
        i += 1;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      while (i < sql.length && sql[i] !== '\n') i += 1;
      continue;
    }
    if (ch === '/' && sql[i + 1] === '*') {
      let cDepth = 1;
      i += 2;
      while (i < sql.length && cDepth > 0) {
        if (sql[i] === '/' && sql[i + 1] === '*') {
          cDepth += 1;
          i += 2;
        } else if (sql[i] === '*' && sql[i + 1] === '/') {
          cDepth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      i -= 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && /^ORDER\s+BY\b/i.test(sql.slice(i))) {
      return true;
    }
  }
  return false;
}

function normalizeBenchmarkSql(rawSql: string): string {
  const trimmed = rawSql.trim().replace(/;+\s*$/, '').trim();
  if (!trimmed) {
    throw new Error('SQL query cannot be empty.');
  }

  // Strip leading comments to verify the statement starts with SELECT, WITH, VALUES, or TABLE
  let stripped = trimmed;
  while (stripped.startsWith('--') || stripped.startsWith('/*')) {
    if (stripped.startsWith('--')) {
      const nl = stripped.indexOf('\n');
      stripped = nl === -1 ? '' : stripped.slice(nl + 1).trim();
    } else {
      const end = stripped.indexOf('*/');
      stripped = end === -1 ? '' : stripped.slice(end + 2).trim();
    }
  }

  if (!/^(?:SELECT|WITH|VALUES|TABLE)\b/i.test(stripped)) {
    throw new Error(
      'Benchmark queries must be read-only SELECT or WITH ... SELECT statements. Use the Custom Index Console for index DDL.'
    );
  }

  return trimmed;
}

/**
 * Validate that statements submitted to the Custom Index Console are restricted to
 * index management and statistics maintenance (CREATE [UNIQUE] INDEX, DROP INDEX,
 * REINDEX, ANALYZE, VACUUM) so transaction blocks (BEGIN) or table drops cannot
 * wedge the PGlite session or desync dependent panels.
 */
function validateIndexConsoleSql(rawSql: string): string[] {
  const statements: { normalized: string; raw: string }[] = [];
  let buf = '';
  let rawBuf = '';
  let i = 0;
  const n = rawSql.length;

  while (i < n) {
    const ch = rawSql[i];
    const next = i + 1 < n ? rawSql[i + 1] : '';

    // Line comment
    if (ch === '-' && next === '-') {
      const start = i;
      i += 2;
      while (i < n && rawSql[i] !== '\n') i += 1;
      buf += ' ';
      rawBuf += rawSql.slice(start, i);
      continue;
    }

    // Block comment
    if (ch === '/' && next === '*') {
      const start = i;
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (rawSql[i] === '/' && rawSql[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (rawSql[i] === '*' && rawSql[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      buf += ' ';
      rawBuf += rawSql.slice(start, i);
      continue;
    }

    // Single-quoted or E'...' string literal
    if (ch === "'" || ((ch === 'e' || ch === 'E') && next === "'")) {
      const start = i;
      const isEsc = ch !== "'";
      if (isEsc) i += 1;
      i += 1;
      while (i < n) {
        if (isEsc && rawSql[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (rawSql[i] === "'") {
          if (rawSql[i + 1] === "'") {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      buf += " '' ";
      rawBuf += rawSql.slice(start, i);
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      const start = i;
      i += 1;
      while (i < n) {
        if (rawSql[i] === '"') {
          if (rawSql[i + 1] === '"') {
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        i += 1;
      }
      buf += ' "ident" ';
      rawBuf += rawSql.slice(start, i);
      continue;
    }

    if (ch === ';') {
      const trimmed = buf.trim();
      const rawTrimmed = rawBuf.trim();
      if (trimmed) statements.push({ normalized: trimmed, raw: rawTrimmed });
      buf = '';
      rawBuf = '';
      i += 1;
      continue;
    }

    buf += ch;
    rawBuf += ch;
    i += 1;
  }

  const tail = buf.trim();
  const rawTail = rawBuf.trim();
  if (tail) statements.push({ normalized: tail, raw: rawTail });

  if (statements.length === 0) {
    throw new Error('Enter a CREATE INDEX, DROP INDEX, REINDEX, ANALYZE, or VACUUM statement.');
  }

  const allowedPattern =
    /^(?:CREATE\s+(?:UNIQUE\s+)?INDEX\b|DROP\s+INDEX\b|REINDEX\b|ANALYZE\b|VACUUM\b)/i;

  for (const stmt of statements) {
    if (!allowedPattern.test(stmt.normalized)) {
      throw new Error(
        'Custom Index Console only permits CREATE [UNIQUE] INDEX, DROP INDEX, REINDEX, ANALYZE, and VACUUM statements. Edit table DDL in Step 1.'
      );
    }
  }

  return statements.map((s) => `${s.raw};`);
}

async function resetSchemas(pg: PGlite): Promise<void> {
  const customSchemas = await pg.query<{ nspname: string }>(`
    SELECT nspname
    FROM pg_namespace
    WHERE nspname NOT IN ('pg_catalog', 'information_schema', 'public')
      AND nspname NOT LIKE 'pg_toast%'
      AND nspname NOT LIKE 'pg_temp%'
    ORDER BY nspname;
  `);

  for (const row of customSchemas.rows) {
    await pg.exec(`DROP SCHEMA IF EXISTS ${quoteIdent(row.nspname)} CASCADE;`);
  }

  await pg.exec('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
}

async function introspectSchema(pg: PGlite): Promise<SandboxSchemaSnapshot> {
  // 1. Enum values map keyed by "schema.typname" and bare "typname"
  const enumRes = await pg.query<{
    schema_name: string;
    type_name: string;
    enum_label: string;
  }>(`
    SELECT
      n.nspname AS schema_name,
      t.typname AS type_name,
      e.enumlabel AS enum_label
    FROM pg_enum e
    JOIN pg_type t ON t.oid = e.enumtypid
    JOIN pg_namespace n ON n.oid = t.typnamespace
    WHERE n.nspname NOT IN ('pg_catalog', 'information_schema')
    ORDER BY n.nspname, t.typname, e.enumsortorder;
  `);

  const enumMap = new Map<string, string[]>();
  for (const row of enumRes.rows) {
    const qualified = `${row.schema_name}.${row.type_name}`;
    const list = enumMap.get(qualified) ?? [];
    list.push(row.enum_label);
    enumMap.set(qualified, list);
    if (!enumMap.has(row.type_name)) {
      enumMap.set(row.type_name, list);
    }
  }

  // 2. Regular non-partition tables and sizes
  const tablesRes = await pg.query<{
    schema_name: string;
    table_name: string;
    total_size_bytes: string | number;
    total_size_pretty: string;
    table_size_pretty: string;
    index_size_pretty: string;
  }>(`
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      pg_total_relation_size(c.oid)::bigint AS total_size_bytes,
      pg_size_pretty(pg_total_relation_size(c.oid)) AS total_size_pretty,
      pg_size_pretty(pg_table_size(c.oid)) AS table_size_pretty,
      pg_size_pretty(pg_indexes_size(c.oid)) AS index_size_pretty
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE c.relkind = 'r'
      AND NOT c.relispartition
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp%'
    ORDER BY n.nspname, c.relname;
  `);

  // 3. Columns from information_schema + pg_attribute format_type
  const colsRes = await pg.query<{
    table_schema: string;
    table_name: string;
    column_name: string;
    data_type: string;
    udt_schema: string;
    udt_name: string;
    formatted_type: string;
    is_nullable: string;
    column_default: string | null;
    is_identity: string;
    identity_generation: 'ALWAYS' | 'BY DEFAULT' | null;
    is_generated: string;
    character_maximum_length: number | null;
    numeric_precision: number | null;
    numeric_scale: number | null;
  }>(`
    SELECT
      isc.table_schema,
      isc.table_name,
      isc.column_name,
      isc.data_type,
      isc.udt_schema,
      isc.udt_name,
      format_type(a.atttypid, a.atttypmod) AS formatted_type,
      isc.is_nullable,
      isc.column_default,
      isc.is_identity,
      isc.identity_generation,
      isc.is_generated,
      isc.character_maximum_length,
      isc.numeric_precision,
      isc.numeric_scale
    FROM information_schema.columns isc
    JOIN pg_namespace n ON n.nspname = isc.table_schema
    JOIN pg_class c ON c.relnamespace = n.oid AND c.relname = isc.table_name
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = isc.column_name AND a.attnum > 0 AND NOT a.attisdropped
    WHERE c.relkind = 'r'
      AND NOT c.relispartition
      AND isc.table_schema NOT IN ('pg_catalog', 'information_schema')
      AND isc.table_schema NOT LIKE 'pg_toast%'
      AND isc.table_schema NOT LIKE 'pg_temp%'
    ORDER BY isc.table_schema, isc.table_name, isc.ordinal_position;
  `);

  // 4. Primary keys, unique constraints, check constraints from pg_constraint
  const pkAndUniqueRes = await pg.query<{
    schema_name: string;
    table_name: string;
    constraint_name: string;
    contype: 'p' | 'u';
    columns: string[];
  }>(`
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      con.conname AS constraint_name,
      con.contype::text AS contype,
      ARRAY(
        SELECT a.attname
        FROM unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord)
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = k.attnum
        ORDER BY k.ord
      ) AS columns
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.contype IN ('p', 'u')
      AND c.relkind = 'r'
      AND NOT c.relispartition
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp%';
  `);

  const checkRes = await pg.query<{
    schema_name: string;
    table_name: string;
    constraint_name: string;
    definition: string;
  }>(`
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      con.conname AS constraint_name,
      pg_get_constraintdef(con.oid) AS definition
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE con.contype = 'c'
      AND c.relkind = 'r'
      AND NOT c.relispartition
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp%';
  `);

  // 5. Foreign keys from pg_constraint (preserving composite key ordinality)
  const fkRes = await pg.query<{
    schema_name: string;
    table_name: string;
    constraint_name: string;
    column_name: string;
    referenced_schema: string;
    referenced_table: string;
    referenced_column: string;
    ord: number;
  }>(`
    SELECT
      n.nspname AS schema_name,
      c.relname AS table_name,
      con.conname AS constraint_name,
      a.attname AS column_name,
      rn.nspname AS referenced_schema,
      rc.relname AS referenced_table,
      ra.attname AS referenced_column,
      cols.ord::int AS ord
    FROM pg_constraint con
    JOIN pg_class c ON c.oid = con.conrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_class rc ON rc.oid = con.confrelid
    JOIN pg_namespace rn ON rn.oid = rc.relnamespace
    CROSS JOIN LATERAL unnest(con.conkey, con.confkey) WITH ORDINALITY AS cols(src_attnum, ref_attnum, ord)
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = cols.src_attnum
    JOIN pg_attribute ra ON ra.attrelid = rc.oid AND ra.attnum = cols.ref_attnum
    WHERE con.contype = 'f'
      AND c.relkind = 'r'
      AND NOT c.relispartition
      AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      AND n.nspname NOT LIKE 'pg_toast%'
      AND n.nspname NOT LIKE 'pg_temp%'
    ORDER BY n.nspname, c.relname, con.conname, cols.ord;
  `);

  // 6. Indexes from pg_indexes + pg_class + pg_index + constraint backing info
  const idxRes = await pg.query<{
    schemaname: string;
    tablename: string;
    indexname: string;
    indexdef: string;
    is_primary: boolean;
    is_unique: boolean;
    is_constraint_backed: boolean;
    constraint_name: string | null;
    size_bytes: string | number;
    size_pretty: string;
  }>(`
    SELECT
      pi.schemaname,
      pi.tablename,
      pi.indexname,
      pi.indexdef,
      ix.indisprimary AS is_primary,
      ix.indisunique AS is_unique,
      (con.oid IS NOT NULL) AS is_constraint_backed,
      con.conname AS constraint_name,
      pg_relation_size(ic.oid)::bigint AS size_bytes,
      pg_size_pretty(pg_relation_size(ic.oid)) AS size_pretty
    FROM pg_indexes pi
    JOIN pg_namespace n ON n.nspname = pi.schemaname
    JOIN pg_class ic ON ic.relnamespace = n.oid AND ic.relname = pi.indexname
    JOIN pg_index ix ON ix.indexrelid = ic.oid
    LEFT JOIN pg_constraint con ON con.conindid = ic.oid
    WHERE pi.schemaname NOT IN ('pg_catalog', 'information_schema')
      AND pi.schemaname NOT LIKE 'pg_toast%'
      AND pi.schemaname NOT LIKE 'pg_temp%'
    ORDER BY pi.schemaname, pi.tablename, ix.indisprimary DESC, pi.indexname;
  `);

  // Group metadata by qualified table name
  const pkMap = new Map<string, string[]>();
  const singleUniqueMap = new Map<string, Set<string>>();
  const uniqueGroupsMap = new Map<string, string[][]>();

  for (const row of pkAndUniqueRes.rows) {
    const key = qualifyTableName(row.schema_name, row.table_name);
    const cols = Array.isArray(row.columns) ? row.columns : [];
    if (row.contype === 'p') {
      pkMap.set(key, cols);
    } else if (row.contype === 'u') {
      if (cols.length === 1) {
        const set = singleUniqueMap.get(key) ?? new Set<string>();
        set.add(cols[0]);
        singleUniqueMap.set(key, set);
      } else if (cols.length > 1) {
        const list = uniqueGroupsMap.get(key) ?? [];
        list.push(cols);
        uniqueGroupsMap.set(key, list);
      }
    }
  }

  const fkMap = new Map<string, SandboxForeignKey[]>();
  const fkGroupByTableAndName = new Map<string, SandboxForeignKeyGroup>();
  const fkGroupsMap = new Map<string, SandboxForeignKeyGroup[]>();

  for (const row of fkRes.rows) {
    const key = qualifyTableName(row.schema_name, row.table_name);
    const list = fkMap.get(key) ?? [];
    list.push({
      constraintName: row.constraint_name,
      columnName: row.column_name,
      referencedSchema: row.referenced_schema,
      referencedTable: row.referenced_table,
      referencedColumn: row.referenced_column,
    });
    fkMap.set(key, list);

    const groupKey = `${key}::${row.constraint_name}`;
    let group = fkGroupByTableAndName.get(groupKey);
    if (!group) {
      group = {
        constraintName: row.constraint_name,
        columns: [],
        referencedSchema: row.referenced_schema,
        referencedTable: row.referenced_table,
        referencedColumns: [],
      };
      fkGroupByTableAndName.set(groupKey, group);
      const grpList = fkGroupsMap.get(key) ?? [];
      grpList.push(group);
      fkGroupsMap.set(key, grpList);
    }
    group.columns.push(row.column_name);
    group.referencedColumns.push(row.referenced_column);
  }

  const checkMap = new Map<string, SandboxCheckConstraint[]>();
  for (const row of checkRes.rows) {
    const key = qualifyTableName(row.schema_name, row.table_name);
    const list = checkMap.get(key) ?? [];
    list.push({
      name: row.constraint_name,
      definition: row.definition,
    });
    checkMap.set(key, list);
  }

  const allIndexes: SandboxIndex[] = [];
  const indexMap = new Map<string, SandboxIndex[]>();
  for (const row of idxRes.rows) {
    const item: SandboxIndex = {
      schema: row.schemaname,
      tableName: row.tablename,
      indexName: row.indexname,
      definition: row.indexdef,
      isPrimary: Boolean(row.is_primary),
      isUnique: Boolean(row.is_unique),
      isConstraintBacked: Boolean(row.is_constraint_backed),
      constraintName: row.constraint_name ?? null,
      sizeBytes: Number(row.size_bytes ?? 0),
      sizePretty: row.size_pretty ?? '0 bytes',
    };
    allIndexes.push(item);
    const key = qualifyTableName(row.schemaname, row.tablename);
    const list = indexMap.get(key) ?? [];
    list.push(item);
    indexMap.set(key, list);
  }

  const colsMap = new Map<string, SandboxColumn[]>();
  for (const row of colsRes.rows) {
    const key = qualifyTableName(row.table_schema, row.table_name);
    const pkCols = pkMap.get(key) ?? [];
    const pkSet = new Set(pkCols);
    const uniqSet = singleUniqueMap.get(key);
    const isEnumArray = row.udt_name.startsWith('_');
    const lookupUdt = isEnumArray ? row.udt_name.slice(1) : row.udt_name;
    const enumVals =
      row.data_type === 'USER-DEFINED' || isEnumArray
        ? (enumMap.get(`${row.udt_schema}.${lookupUdt}`) ??
          enumMap.get(lookupUdt) ??
          null)
        : null;

    const list = colsMap.get(key) ?? [];
    list.push({
      name: row.column_name,
      dataType: row.data_type,
      udtName: row.udt_name,
      formattedType: row.formatted_type,
      nullable: row.is_nullable === 'YES',
      defaultValue: row.column_default,
      isIdentity: row.is_identity === 'YES',
      identityGeneration: row.identity_generation,
      isGenerated: row.is_generated === 'ALWAYS',
      isPrimaryKey: pkSet.has(row.column_name),
      isUnique: Boolean(uniqSet?.has(row.column_name)),
      maxLength: row.character_maximum_length,
      numericPrecision: row.numeric_precision,
      numericScale: row.numeric_scale,
      enumValues: enumVals,
    });
    colsMap.set(key, list);
  }

  // Exact row counts per table
  const tables: SandboxTable[] = [];
  for (const t of tablesRes.rows) {
    const key = qualifyTableName(t.schema_name, t.table_name);
    let rowCount = 0;
    try {
      const cntRes = await pg.query<{ cnt: string | number }>(
        `SELECT count(*)::bigint AS cnt FROM ${quoteQualified(t.schema_name, t.table_name)};`
      );
      rowCount = Number(cntRes.rows[0]?.cnt ?? 0);
    } catch {
      rowCount = 0;
    }

    tables.push({
      schema: t.schema_name,
      name: t.table_name,
      qualifiedName: key,
      rowCount,
      totalSizeBytes: Number(t.total_size_bytes ?? 0),
      totalSizePretty: t.total_size_pretty ?? '0 bytes',
      tableSizePretty: t.table_size_pretty ?? '0 bytes',
      indexSizePretty: t.index_size_pretty ?? '0 bytes',
      columns: colsMap.get(key) ?? [],
      primaryKeyColumns: pkMap.get(key) ?? [],
      foreignKeys: fkMap.get(key) ?? [],
      foreignKeyGroups: fkGroupsMap.get(key) ?? [],
      uniqueColumnGroups: uniqueGroupsMap.get(key) ?? [],
      checkConstraints: checkMap.get(key) ?? [],
      indexes: indexMap.get(key) ?? [],
    });
  }

  return {
    tables,
    indexes: allIndexes,
    postgresVersion: cachedPostgresVersion,
    appliedAt: new Date().toISOString(),
  };
}

async function applyReadOnlySettings(
  pg: PGlite,
  plannerSettings: PlannerSettings
): Promise<void> {
  await pg.exec('BEGIN TRANSACTION READ ONLY;');
  await pg.exec("SET LOCAL statement_timeout = '8000ms';");
  await pg.exec("SET LOCAL lock_timeout = '1000ms';");

  for (const key of ALLOWED_PLANNER_KEYS) {
    const toggle = plannerSettings[key] ? 'on' : 'off';
    await pg.exec(`SET LOCAL ${key} = ${toggle};`);
  }
}

async function runExplainIteration(
  pg: PGlite,
  normalizedSql: string,
  plannerSettings: PlannerSettings
): Promise<AnalyzedPlan> {
  try {
    await applyReadOnlySettings(pg, plannerSettings);
    const res = await pg.query<Record<string, unknown>>(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)\n${normalizedSql}`
    );
    await pg.exec('COMMIT;');

    const firstRow = res.rows[0];
    if (!firstRow) {
      throw new Error('PostgreSQL returned an empty EXPLAIN payload.');
    }

    const rawValue = firstRow['QUERY PLAN'] ?? Object.values(firstRow)[0];
    const parsed = (
      typeof rawValue === 'string' ? JSON.parse(rawValue) : rawValue
    ) as RawExplainEnvelope[];

    return analyzeExplainJson(parsed);
  } catch (err) {
    try {
      await pg.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

async function computeResultFingerprint(
  pg: PGlite,
  normalizedSql: string,
  plannerSettings: PlannerSettings
): Promise<{
  fingerprint: string;
  fetchedCount: number;
  truncated: boolean;
  columns: string[];
  sampleRows: Record<string, unknown>[];
}> {
  try {
    await applyReadOnlySettings(pg, plannerSettings);
    // Newlines around normalizedSql ensure trailing `--` comments cannot break the closing paren
    const wrappedSql = `
      SELECT
        LEFT(_row_txt, ${MAX_FINGERPRINT_ROW_BYTES + 1}) AS row_json,
        octet_length(_row_txt) AS row_bytes
      FROM (
        SELECT row_to_json(_db_src)::text AS _row_txt
        FROM (
${normalizedSql}
        ) AS _db_src
        LIMIT ${MAX_FINGERPRINT_ROWS + 1}
      ) AS _bounded
    `;
    const res = await pg.query<{ row_json: string; row_bytes: number }>(
      wrappedSql
    );
    await pg.exec('COMMIT;');

    const truncated = res.rows.length > MAX_FINGERPRINT_ROWS;
    const rowsToProcess = truncated
      ? res.rows.slice(0, MAX_FINGERPRINT_ROWS)
      : res.rows;

    const rawRowStrings: string[] = [];
    const sampleRows: Record<string, unknown>[] = [];
    let columns: string[] = [];
    let cumulativeBytes = 0;

    for (let i = 0; i < rowsToProcess.length; i += 1) {
      const rowBytes = Number(rowsToProcess[i].row_bytes ?? 0);
      if (rowBytes > MAX_FINGERPRINT_ROW_BYTES) {
        throw new Error(
          `Query result row exceeds maximum allowed ${MAX_FINGERPRINT_ROW_BYTES.toLocaleString('en-US')}-byte payload limit.`
        );
      }

      const rawJson = rowsToProcess[i].row_json;
      cumulativeBytes += rowBytes;
      if (cumulativeBytes > MAX_FINGERPRINT_TOTAL_BYTES) {
        throw new Error(
          'Query result payload exceeds maximum allowed 16 MB fingerprint buffer.'
        );
      }

      if (i < SAMPLE_PREVIEW_LIMIT) {
        const parsed = JSON.parse(rawJson) as Record<string, unknown>;
        if (i === 0 && parsed && typeof parsed === 'object') {
          columns = Object.keys(parsed);
        }
        sampleRows.push(parsed);
      }

      // Hash raw PostgreSQL row_to_json text directly so duplicate column names
      // and >53-bit BIGINT / high-precision NUMERIC digits are preserved faithfully.
      rawRowStrings.push(rawJson);
    }

    rawRowStrings.sort();
    const fingerprint = await sha256HexPrefix(rawRowStrings);

    return {
      fingerprint,
      fetchedCount: rowsToProcess.length,
      truncated,
      columns,
      sampleRows,
    };
  } catch (err) {
    try {
      await pg.exec('ROLLBACK;');
    } catch {
      // Ignore rollback errors
    }
    throw err;
  }
}

async function benchmarkSingleQuery(
  pg: PGlite,
  rawSql: string,
  iterations: 1 | 3,
  plannerSettings: PlannerSettings
): Promise<QueryBenchmarkMetrics> {
  const normalizedSql = normalizeBenchmarkSql(rawSql);
  const plans: AnalyzedPlan[] = [];
  const timings: IterationTiming[] = [];

  for (let i = 1; i <= iterations; i += 1) {
    const analyzed = await runExplainIteration(
      pg,
      normalizedSql,
      plannerSettings
    );
    plans.push(analyzed);
    timings.push({
      iteration: i,
      executionTimeMs: analyzed.executionTimeMs,
      planningTimeMs: analyzed.planningTimeMs,
      sharedHitBlocks: analyzed.totalSharedHitBlocks,
      sharedReadBlocks: analyzed.totalSharedReadBlocks,
    });
  }

  const sortedIndices = plans
    .map((plan, idx) => ({ idx, time: plan.executionTimeMs }))
    .sort((a, b) => a.time - b.time);

  const medianEntry = sortedIndices[Math.floor(sortedIndices.length / 2)];
  const medianPlan = plans[medianEntry.idx];

  const execTimes = sortedIndices.map((item) => item.time);
  const planTimes = plans.map((p) => p.planningTimeMs).sort((a, b) => a - b);

  const fp = await computeResultFingerprint(pg, normalizedSql, plannerSettings);

  return {
    normalizedSql,
    iterations: timings,
    medianExecutionMs: round(medianPlan.executionTimeMs, 3),
    minExecutionMs: round(execTimes[0], 3),
    maxExecutionMs: round(execTimes[execTimes.length - 1], 3),
    medianPlanningMs: round(planTimes[Math.floor(planTimes.length / 2)], 3),
    totalSharedHitBlocks: medianPlan.totalSharedHitBlocks,
    totalSharedReadBlocks: medianPlan.totalSharedReadBlocks,
    cacheHitRatio: medianPlan.cacheHitRatio,
    actualRows: medianPlan.actualRows,
    plan: medianPlan,
    columns: fp.columns,
    sampleRows: fp.sampleRows,
    fingerprint: fp.fingerprint,
    fingerprintTruncated: fp.truncated,
  };
}

function buildComparison(
  a: QueryBenchmarkMetrics,
  b: QueryBenchmarkMetrics
): BenchmarkComparison {
  const timeA = Math.max(a.medianExecutionMs, 0.001);
  const timeB = Math.max(b.medianExecutionMs, 0.001);

  const speedupFactor = round(timeA / timeB, 2);
  const percentChange = round(((timeB - timeA) / timeA) * 100, 1);
  const timeDeltaMs = round(timeA - timeB, 3);

  const blocksA = a.totalSharedHitBlocks + a.totalSharedReadBlocks;
  const blocksB = b.totalSharedHitBlocks + b.totalSharedReadBlocks;
  const bufferDeltaBlocks = blocksA - blocksB;
  const bufferReductionPct =
    blocksA > 0 ? round(((blocksA - blocksB) / blocksA) * 100, 1) : 0;

  let winner: 'B' | 'A' | 'tie' = 'tie';
  if (Math.abs(percentChange) >= 3) {
    winner = timeB < timeA ? 'B' : 'A';
  }

  return {
    speedupFactor,
    percentChange,
    timeDeltaMs,
    bufferDeltaBlocks,
    bufferReductionPct,
    winner,
  };
}

function buildEquivalence(
  a: QueryBenchmarkMetrics,
  b: QueryBenchmarkMetrics
): EquivalenceResult {
  const rowCountMatch = a.actualRows === b.actualRows;
  const hashMatch = a.fingerprint === b.fingerprint;
  const matches = rowCountMatch && hashMatch;
  const truncated = a.fingerprintTruncated || b.fingerprintTruncated;
  const unorderedTruncated =
    truncated &&
    rowCountMatch &&
    !hashMatch &&
    (!hasTopLevelOrderBy(a.normalizedSql) || !hasTopLevelOrderBy(b.normalizedSql));

  let reason = 'Row counts and sorted output SHA-256 fingerprints match exactly.';
  if (!rowCountMatch) {
    reason = `Row count differs: Query A returned ${a.actualRows} rows while Query B returned ${b.actualRows} rows.`;
  } else if (unorderedTruncated) {
    reason = `Inconclusive: both queries returned ${a.actualRows} rows (> ${MAX_FINGERPRINT_ROWS} sample cap) without a top-level ORDER BY, so different scan orders sampled different subsets.`;
  } else if (!hashMatch) {
    reason =
      'Row counts match, but column names or row values differ between Query A and Query B.';
  } else if (truncated) {
    reason = `Row counts (${a.actualRows}) and first ${MAX_FINGERPRINT_ROWS} sorted rows match.`;
  }

  return {
    matches,
    inconclusive: unorderedTruncated || undefined,
    rowCountA: a.actualRows,
    rowCountB: b.actualRows,
    fingerprintA: a.fingerprint,
    fingerprintB: b.fingerprint,
    truncated,
    reason,
  };
}

async function handleSynthesize(
  pg: PGlite,
  plan: SynthesizeExecutionPlan
): Promise<SynthesizeResult> {
  const totalStart = performance.now();

  if (plan.truncateSql) {
    await pg.exec(plan.truncateSql);
  }

  const stats: TableSynthStats[] = [];
  let totalRows = 0;

  for (const tblPlan of plan.tablePlans) {
    const start = performance.now();
    if (tblPlan.insertSql) {
      await pg.exec(tblPlan.insertSql);
    }
    for (const postSql of tblPlan.postInsertSql) {
      await pg.exec(postSql);
    }
    // VACUUM ANALYZE refreshes both planner statistics and visibility maps so
    // newly seeded tables can achieve true 0-heap-fetch Index Only Scans.
    await pg.exec(`VACUUM ANALYZE ${quoteQualified(tblPlan.schema, tblPlan.name)};`);
    const durationMs = round(performance.now() - start, 1);

    const regclassLiteral = quoteQualified(tblPlan.schema, tblPlan.name).replace(
      /'/g,
      "''"
    );
    const metaRes = await pg.query<{
      cnt: string | number;
      size_bytes: string | number;
      size_pretty: string;
    }>(`
      SELECT
        (SELECT count(*)::bigint FROM ${quoteQualified(tblPlan.schema, tblPlan.name)}) AS cnt,
        pg_total_relation_size('${regclassLiteral}'::regclass)::bigint AS size_bytes,
        pg_size_pretty(pg_total_relation_size('${regclassLiteral}'::regclass)) AS size_pretty;
    `);

    const row = metaRes.rows[0];
    const rowCount = Number(row?.cnt ?? 0);
    totalRows += rowCount;
    stats.push({
      qualifiedName: tblPlan.qualifiedName,
      rowCount,
      durationMs,
      totalSizeBytes: Number(row?.size_bytes ?? 0),
      totalSizePretty: row?.size_pretty ?? '0 bytes',
    });
  }

  const schema = await introspectSchema(pg);
  const totalDurationMs = round(performance.now() - totalStart, 1);

  return {
    tables: stats,
    totalRows,
    totalDurationMs,
    schema,
  };
}

async function handleRequest(
  req: WorkerRpcRequest
): Promise<WorkerRpcResponse> {
  const pg = await ensureDb();

  switch (req.action) {
    case 'init': {
      return {
        id: req.id,
        ok: true,
        result: { postgresVersion: cachedPostgresVersion },
      };
    }

    case 'applySchema': {
      const payload = req.payload as { ddl: string };
      const start = performance.now();
      await resetSchemas(pg);
      try {
        if (payload.ddl.trim()) {
          await pg.exec(payload.ddl);
        }
      } catch (err) {
        // Leave the in-memory DB cleanly reset if DDL failed halfway through
        try {
          await resetSchemas(pg);
        } catch {
          // Ignore cleanup errors
        }
        throw err;
      }
      const schema = await introspectSchema(pg);
      return {
        id: req.id,
        ok: true,
        result: { schema, durationMs: round(performance.now() - start, 1) },
      };
    }

    case 'introspect': {
      const schema = await introspectSchema(pg);
      return { id: req.id, ok: true, result: { schema } };
    }

    case 'synthesize': {
      const payload = req.payload as { plan: SynthesizeExecutionPlan };
      const result = await handleSynthesize(pg, payload.plan);
      return { id: req.id, ok: true, result };
    }

    case 'execIndexDdl': {
      const payload = req.payload as { sql: string };
      const statements = validateIndexConsoleSql(payload.sql);
      const start = performance.now();
      for (const stmt of statements) {
        await pg.exec(stmt);
      }
      await pg.exec('VACUUM ANALYZE;');
      const durationMs = round(performance.now() - start, 1);
      const schema = await introspectSchema(pg);
      return { id: req.id, ok: true, result: { schema, durationMs } };
    }

    case 'dropIndex': {
      const payload = req.payload as { schema: string; indexName: string };
      await pg.exec(
        `DROP INDEX IF EXISTS ${quoteQualified(payload.schema, payload.indexName)};`
      );
      await pg.exec('ANALYZE;');
      const schema = await introspectSchema(pg);
      return { id: req.id, ok: true, result: { schema } };
    }

    case 'runAnalyze': {
      const start = performance.now();
      await pg.exec('VACUUM ANALYZE;');
      const durationMs = round(performance.now() - start, 1);
      const schema = await introspectSchema(pg);
      return { id: req.id, ok: true, result: { schema, durationMs } };
    }

    case 'benchmark': {
      const payload = req.payload as SandboxBenchmarkRequest;
      if (payload.mode === 'ab' && (!payload.queryB || !payload.queryB.trim())) {
        throw new Error('Query B is required when running in A/B comparison mode.');
      }

      const queryA = await benchmarkSingleQuery(
        pg,
        payload.queryA,
        payload.iterations,
        payload.plannerSettings
      );

      let queryB: QueryBenchmarkMetrics | null = null;
      let comparison: BenchmarkComparison | null = null;
      let equivalence: EquivalenceResult | null = null;

      if (payload.mode === 'ab' && payload.queryB) {
        queryB = await benchmarkSingleQuery(
          pg,
          payload.queryB,
          payload.iterations,
          payload.plannerSettings
        );
        comparison = buildComparison(queryA, queryB);
        equivalence = buildEquivalence(queryA, queryB);
      }

      const idxRes = await pg.query<{ indexname: string }>(`
        SELECT indexname
        FROM pg_indexes
        WHERE schemaname NOT IN ('pg_catalog', 'information_schema')
          AND schemaname NOT LIKE 'pg_toast%'
        ORDER BY indexname;
      `);

      const response: BenchmarkResponse = {
        mode: payload.mode,
        iterations: payload.iterations,
        plannerSettings: payload.plannerSettings,
        activeIndexes: idxRes.rows.map((r) => r.indexname),
        executedAt: new Date().toISOString(),
        queryA,
        queryB,
        comparison,
        equivalence,
      };

      return { id: req.id, ok: true, result: response };
    }

    default: {
      const unknownAction: never = req.action;
      throw new Error(`Unsupported worker action: ${String(unknownAction)}`);
    }
  }
}

self.addEventListener('message', (event: MessageEvent<WorkerRpcRequest>) => {
  const req = event.data;
  requestQueue = requestQueue.then(async () => {
    try {
      const res = await handleRequest(req);
      self.postMessage(res);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : 'Unexpected PGlite worker error.';
      const res: WorkerRpcResponse<WorkerAction> = {
        id: req.id,
        ok: false,
        error: message,
      };
      self.postMessage(res);
    }
  });
});
