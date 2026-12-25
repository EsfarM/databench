import type {
  DistributionMode,
  SandboxColumn,
  SandboxForeignKey,
  SandboxTable,
  SynthesizeExecutionPlan,
  SynthesizeOptions,
  TableSynthPlan,
} from './types';

export const SOFT_ROW_GUARDRAIL = 150_000;
export const ROW_COUNT_PRESETS = [1_000, 10_000, 25_000, 50_000, 100_000] as const;

export function quoteIdent(ident: string): string {
  return `"${ident.replace(/"/g, '""')}"`;
}

export function quoteQualified(schema: string, name: string): string {
  return `${quoteIdent(schema)}.${quoteIdent(name)}`;
}

export function qualifyTableName(schema: string, name: string): string {
  return `${schema}.${name}`;
}

export interface TopologicalSortResult {
  ordered: SandboxTable[];
  warnings: string[];
  cycleBrokenEdges: string[];
}

/**
 * Topologically order tables so parent tables are populated before child tables
 * referencing them via foreign keys. Self-referencing FKs are excluded from
 * inter-table dependency edges and handled cleanly in a second pass.
 */
export function topologicalSortTables(
  tables: SandboxTable[]
): TopologicalSortResult {
  const byName = new Map<string, SandboxTable>();
  for (const tbl of tables) {
    byName.set(tbl.qualifiedName, tbl);
  }

  // Adjacency: parent -> Set<child>, plus inDegree[child] = count of distinct parents
  const childrenMap = new Map<string, Set<string>>();
  const parentsMap = new Map<string, Set<string>>();
  const warnings: string[] = [];
  const cycleBrokenEdges: string[] = [];

  for (const tbl of tables) {
    childrenMap.set(tbl.qualifiedName, new Set());
    parentsMap.set(tbl.qualifiedName, new Set());
  }

  for (const tbl of tables) {
    for (const fk of tbl.foreignKeys) {
      const parentKey = qualifyTableName(fk.referencedSchema, fk.referencedTable);
      if (parentKey === tbl.qualifiedName) {
        // Self-referencing FK: handled in a second pass
        continue;
      }
      if (!byName.has(parentKey)) {
        warnings.push(
          `Foreign key ${tbl.name}.${fk.columnName} references external table ${parentKey} which is not in the active schema.`
        );
        continue;
      }
      parentsMap.get(tbl.qualifiedName)!.add(parentKey);
      childrenMap.get(parentKey)!.add(tbl.qualifiedName);
    }
  }

  const remaining = new Set<string>(tables.map((t) => t.qualifiedName));
  const ordered: SandboxTable[] = [];

  while (remaining.size > 0) {
    // Find all remaining tables whose unresolved parents are empty
    const ready = Array.from(remaining)
      .filter((key) => {
        const parents = parentsMap.get(key)!;
        for (const p of parents) {
          if (remaining.has(p)) return false;
        }
        return true;
      })
      .sort((a, b) => a.localeCompare(b));

    if (ready.length > 0) {
      for (const key of ready) {
        ordered.push(byName.get(key)!);
        remaining.delete(key);
      }
      continue;
    }

    // Mutual FK cycle detected: break deterministically by picking table with fewest unresolved parents (preferring nullable FK)
    const candidates = Array.from(remaining).sort((a, b) => {
      const aTbl = byName.get(a)!;
      const bTbl = byName.get(b)!;
      const aHasNullableCycleFk = aTbl.foreignKeys.some((fk) => {
        const pKey = qualifyTableName(fk.referencedSchema, fk.referencedTable);
        const col = aTbl.columns.find((c) => c.name === fk.columnName);
        return remaining.has(pKey) && pKey !== a && Boolean(col?.nullable);
      });
      const bHasNullableCycleFk = bTbl.foreignKeys.some((fk) => {
        const pKey = qualifyTableName(fk.referencedSchema, fk.referencedTable);
        const col = bTbl.columns.find((c) => c.name === fk.columnName);
        return remaining.has(pKey) && pKey !== b && Boolean(col?.nullable);
      });
      if (aHasNullableCycleFk !== bHasNullableCycleFk) {
        return aHasNullableCycleFk ? -1 : 1;
      }
      return a.localeCompare(b);
    });

    const chosen = candidates[0];
    const unresolvedParents = Array.from(parentsMap.get(chosen)!).filter((p) =>
      remaining.has(p)
    );
    cycleBrokenEdges.push(`${chosen} -> [${unresolvedParents.join(', ')}]`);
    warnings.push(
      `Circular foreign key detected involving ${chosen}. Breaking cycle deterministically so rows can be generated.`
    );
    ordered.push(byName.get(chosen)!);
    remaining.delete(chosen);
  }

  return { ordered, warnings, cycleBrokenEdges };
}

/**
 * Compute sensible default row counts:
 * - Parent / dimension tables referenced by other tables: 2,000 rows
 * - Child / fact tables (referencing parents, not referenced): 30,000 rows
 * - Standalone tables (no FKs in schema): 25,000 rows
 */
export function computeDefaultRowCounts(
  tables: SandboxTable[]
): Record<string, number> {
  const referencedSet = new Set<string>();
  const referencingSet = new Set<string>();

  for (const tbl of tables) {
    for (const fk of tbl.foreignKeys) {
      const parentKey = qualifyTableName(fk.referencedSchema, fk.referencedTable);
      if (parentKey !== tbl.qualifiedName) {
        referencedSet.add(parentKey);
        referencingSet.add(tbl.qualifiedName);
      }
    }
  }

  const defaults: Record<string, number> = {};
  for (const tbl of tables) {
    const isParent = referencedSet.has(tbl.qualifiedName);
    const isChild = referencingSet.has(tbl.qualifiedName);

    if (isParent && !isChild) {
      defaults[tbl.qualifiedName] = 2_000;
    } else if (isParent && isChild) {
      defaults[tbl.qualifiedName] = 5_000;
    } else if (isChild) {
      defaults[tbl.qualifiedName] = 30_000;
    } else {
      defaults[tbl.qualifiedName] = 25_000;
    }
  }

  return defaults;
}

function sqlLiteral(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

/**
 * Build a 1-based array index expression for choosing from an array of length `len`.
 * - Uniform: uniform random across 1..len
 * - Skewed (80/20 power-law): concentrates ~70-80% of picks on the head of the array
 */
function arrayPickIndexExpr(len: number, distribution: DistributionMode): string {
  if (len <= 1) return '1';
  if (distribution === 'skewed') {
    const exponent = len <= 6 ? '3.5' : '6.5';
    return `1 + LEAST(${len - 1}, FLOOR(POWER(random(), ${exponent}) * ${len})::int)`;
  }
  return `1 + LEAST(${len - 1}, FLOOR(random() * ${len})::int)`;
}

/**
 * Extract allowed string literals from simple CHECK constraints like:
 * CHECK (status = ANY (ARRAY['open'::text, 'closed'::text]))
 * or CHECK (status IN ('open', 'closed'))
 */
function extractCheckAllowedStrings(
  table: SandboxTable,
  colName: string
): string[] | null {
  const escapedCol = colName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  for (const chk of table.checkConstraints) {
    const def = chk.definition;
    // Pattern 1: col = ANY (ARRAY['a'::text, 'b'::text])
    const anyRegex = new RegExp(
      `\\b"?${escapedCol}"?\\s*=\\s*ANY\\s*\\(\\s*ARRAY\\s*\\[([^\\]]+)\\]`,
      'i'
    );
    const anyMatch = def.match(anyRegex);
    if (anyMatch) {
      const literals = Array.from(anyMatch[1].matchAll(/'((?:[^']|'')*)'/g)).map((m) =>
        m[1].replace(/''/g, "'")
      );
      if (literals.length > 0) return literals;
    }

    // Pattern 2: col IN ('a', 'b')
    const inRegex = new RegExp(
      `\\b"?${escapedCol}"?\\s+IN\\s*\\(([^)]+)\\)`,
      'i'
    );
    const inMatch = def.match(inRegex);
    if (inMatch) {
      const literals = Array.from(inMatch[1].matchAll(/'((?:[^']|'')*)'/g)).map((m) =>
        m[1].replace(/''/g, "'")
      );
      if (literals.length > 0) return literals;
    }
  }
  return null;
}

function pickStringDomainForColumn(colName: string): string[] | null {
  const lower = colName.toLowerCase();

  if (lower.includes('scan_status')) {
    return ['in_transit', 'arrived_hub', 'out_for_delivery', 'delivered', 'exception'];
  }
  if (lower === 'status' || lower.endsWith('_status') || lower === 'state') {
    return ['posted', 'settled', 'pending', 'failed', 'cancelled'];
  }
  if (lower.includes('event_type') || lower.includes('action_type')) {
    return ['page_view', 'api_call', 'checkout', 'login', 'webhook'];
  }
  if (lower.includes('account_type')) {
    return ['asset', 'liability', 'revenue', 'expense', 'equity'];
  }
  if (lower.includes('entry_type') || lower.includes('direction')) {
    return ['debit', 'credit'];
  }
  if (lower.includes('plan') || lower.includes('tier')) {
    return ['free', 'starter', 'pro', 'enterprise'];
  }
  if (lower === 'role' || lower.endsWith('_role')) {
    return ['member', 'admin', 'viewer', 'owner'];
  }
  if (lower.includes('currency')) {
    return ['USD', 'EUR', 'GBP', 'CAD', 'JPY'];
  }
  if (lower.includes('region')) {
    return ['us-east', 'us-west', 'eu-central', 'ap-south', 'sa-east'];
  }
  if (lower.includes('country')) {
    return ['US', 'CA', 'DE', 'GB', 'JP', 'AU'];
  }
  if (lower.includes('category') || lower.includes('segment')) {
    return ['core', 'growth', 'enterprise', 'consumer', 'partner'];
  }
  if (lower.includes('priority') || lower.includes('severity')) {
    return ['low', 'normal', 'high', 'critical'];
  }

  return null;
}

function wrapMaxLength(expr: string, maxLength: number | null): string {
  if (maxLength && maxLength > 0) {
    return `LEFT(${expr}, ${maxLength})`;
  }
  return expr;
}

function buildTextExpression(
  table: SandboxTable,
  col: SandboxColumn,
  distribution: DistributionMode,
  mustBeUnique: boolean
): string {
  const lower = col.name.toLowerCase();

  if (mustBeUnique) {
    if (lower.includes('email')) {
      return wrapMaxLength(
        `'user_' || g.i || '@example.test'`,
        col.maxLength
      );
    }
    if (lower.includes('slug')) {
      return wrapMaxLength(
        `'org-' || LPAD(g.i::text, 6, '0')`,
        col.maxLength
      );
    }
    if (lower.includes('tracking')) {
      return wrapMaxLength(
        `'TRK-' || LPAD(g.i::text, 9, '0')`,
        col.maxLength
      );
    }
    if (lower.includes('code') || lower.includes('sku')) {
      const prefix = table.name.slice(0, 3).toUpperCase();
      return wrapMaxLength(
        `'${prefix}-' || LPAD(g.i::text, 7, '0')`,
        col.maxLength
      );
    }
    return wrapMaxLength(
      `${sqlLiteral(col.name + '_')} || LPAD(g.i::text, 8, '0')`,
      col.maxLength
    );
  }

  // Respect explicit CHECK constraint string values first
  const checkStrings = extractCheckAllowedStrings(table, col.name);
  if (checkStrings && checkStrings.length > 0) {
    const arrLiteral = `ARRAY[${checkStrings.map(sqlLiteral).join(', ')}]`;
    return wrapMaxLength(
      `(${arrLiteral})[${arrayPickIndexExpr(checkStrings.length, distribution)}]`,
      col.maxLength
    );
  }

  if (lower.includes('email')) {
    const domains = `ARRAY['acme.io', 'globex.com', 'initech.dev', 'northwind.co', 'umbrella.org']`;
    return wrapMaxLength(
      `'user' || g.i || '@' || (${domains})[${arrayPickIndexExpr(5, distribution)}]`,
      col.maxLength
    );
  }

  const domain = pickStringDomainForColumn(col.name);
  if (domain) {
    const arrLiteral = `ARRAY[${domain.map(sqlLiteral).join(', ')}]`;
    return wrapMaxLength(
      `(${arrLiteral})[${arrayPickIndexExpr(domain.length, distribution)}]`,
      col.maxLength
    );
  }

  if (lower.includes('facility')) {
    const hubs = `ARRAY['HUB-EWR', 'HUB-ORD', 'HUB-DFW', 'HUB-LAX', 'HUB-FRA', 'HUB-SIN']`;
    return wrapMaxLength(
      `(${hubs})[${arrayPickIndexExpr(6, distribution)}]`,
      col.maxLength
    );
  }

  if (lower.includes('code') || lower.includes('reference') || lower.includes('sku')) {
    return wrapMaxLength(
      `'REF-' || LPAD(g.i::text, 7, '0')`,
      col.maxLength
    );
  }

  if (lower.includes('name') || lower.includes('title')) {
    const prefixes = `ARRAY['Apex', 'Nova', 'Stratos', 'Meridian', 'Vertex', 'Cobalt']`;
    return wrapMaxLength(
      `(${prefixes})[1 + (g.i % 6)] || ' ' || ${sqlLiteral(table.name)} || ' ' || g.i`,
      col.maxLength
    );
  }

  if (lower.includes('memo') || lower.includes('note') || lower.includes('desc')) {
    const memos = `ARRAY['Automated settlement batch', 'Customer initiated request', 'Scheduled reconciliation', 'Standard fulfillment scan', 'System adjustment']`;
    return wrapMaxLength(
      `(${memos})[${arrayPickIndexExpr(5, distribution)}]`,
      col.maxLength
    );
  }

  return wrapMaxLength(
    `${sqlLiteral(col.name + '_')} || g.i::text`,
    col.maxLength
  );
}

function buildNumericExpression(
  col: SandboxColumn,
  distribution: DistributionMode,
  mustBeUnique: boolean
): string {
  const lower = col.name.toLowerCase();
  const scale = col.numericScale ?? 2;
  const precision = col.numericPrecision ?? 12;
  const maxIntDigits = Math.max(1, precision - scale);
  const cap = Math.min(5000, Math.pow(10, Math.min(maxIntDigits, 6)) - 1);

  if (mustBeUnique) {
    return `(g.i)::numeric(${precision}, ${scale})`;
  }

  let rangeMax = cap;
  if (lower.includes('fee') || lower.includes('tax') || lower.includes('discount')) {
    rangeMax = Math.min(cap, 45);
  } else if (lower.includes('weight')) {
    rangeMax = Math.min(cap, 50);
  } else if (lower.includes('rate') || lower.includes('ratio') || lower.includes('pct')) {
    rangeMax = Math.min(cap, 100);
  }

  const randExpr =
    distribution === 'skewed'
      ? `POWER(random(), 2.5)`
      : `random()`;

  const rawExpr = `ROUND((1 + ${randExpr} * ${Math.max(1, rangeMax - 1)})::numeric, ${scale})`;
  if (col.dataType === 'real' || col.udtName === 'float4') {
    return `(${rawExpr})::real`;
  }
  if (col.dataType === 'double precision' || col.udtName === 'float8') {
    return `(${rawExpr})::double precision`;
  }
  return rawExpr;
}

function buildIntegerExpression(
  col: SandboxColumn,
  distribution: DistributionMode,
  mustBeUnique: boolean
): string {
  const lower = col.name.toLowerCase();
  const isSmallint = col.udtName === 'int2' || col.dataType === 'smallint';
  const isBigint = col.udtName === 'int8' || col.dataType === 'bigint';
  const cast = isSmallint ? '::smallint' : isBigint ? '::bigint' : '::integer';

  if (mustBeUnique) {
    return isSmallint ? `((g.i % 32000) + 1)::smallint` : `g.i${cast}`;
  }

  let maxVal = isSmallint ? 1000 : 10000;
  if (lower.includes('duration') || lower.includes('latency') || lower.includes('ms')) {
    maxVal = 2500;
  } else if (lower.includes('qty') || lower.includes('quantity') || lower.includes('count')) {
    maxVal = 50;
  } else if (lower.includes('age')) {
    maxVal = 85;
  } else if (lower.includes('year')) {
    return `(2023 + FLOOR(random() * 3)::int)${cast}`;
  }

  const randExpr = distribution === 'skewed' ? 'POWER(random(), 3.0)' : 'random()';
  return `(1 + FLOOR(${randExpr} * ${maxVal})::bigint)${cast}`;
}

function buildTimestampExpression(
  col: SandboxColumn,
  distribution: DistributionMode,
  mustBeUnique: boolean
): string {
  const isDate = col.dataType === 'date' || col.udtName === 'date';
  const isTimestamptz =
    col.dataType.includes('with time zone') || col.udtName === 'timestamptz';

  // Span 2023-01-01 through 2025-12-31 (1095 days = 94,608,000 seconds)
  if (isDate) {
    if (mustBeUnique) {
      return `(DATE '2020-01-01' + g.i::int)`;
    }
    const dayOffset =
      distribution === 'skewed'
        ? `FLOOR((1.0 - POWER(random(), 2.8)) * 1095)::int`
        : `FLOOR(random() * 1095)::int`;
    return `(DATE '2023-01-01' + ${dayOffset})`;
  }

  const base = isTimestamptz
    ? `TIMESTAMPTZ '2023-01-01 00:00:00+00'`
    : `TIMESTAMP '2023-01-01 00:00:00'`;

  if (mustBeUnique) {
    return `(${base} + (g.i::text || ' seconds')::interval)`;
  }

  const secOffset =
    distribution === 'skewed'
      ? `FLOOR((1.0 - POWER(random(), 2.8)) * 94608000)::bigint`
      : `FLOOR(random() * 94608000)::bigint`;

  return `(${base} + (${secOffset}::text || ' seconds')::interval)`;
}

/**
 * Generate a PostgreSQL SQL expression for a single non-FK column inside
 * `SELECT ... FROM generate_series(1, N) AS g(i)`.
 */
export function buildColumnValueExpression(
  table: SandboxTable,
  col: SandboxColumn,
  distribution: DistributionMode,
  nullRatio: number,
  mustBeUnique: boolean
): string {
  const dt = col.dataType.toLowerCase();
  const udt = col.udtName.toLowerCase();

  let expr: string;

  // PostgreSQL ENUM type
  if (col.enumValues && col.enumValues.length > 0) {
    const arrLiteral = `ARRAY[${col.enumValues.map(sqlLiteral).join(', ')}]`;
    expr = `(${arrLiteral})[${arrayPickIndexExpr(col.enumValues.length, distribution)}]::${col.formattedType}`;
  } else if (
    dt === 'smallint' ||
    dt === 'integer' ||
    dt === 'bigint' ||
    udt === 'int2' ||
    udt === 'int4' ||
    udt === 'int8'
  ) {
    expr = buildIntegerExpression(col, distribution, mustBeUnique);
  } else if (
    dt === 'numeric' ||
    dt === 'decimal' ||
    dt === 'real' ||
    dt === 'double precision' ||
    udt === 'numeric' ||
    udt === 'float4' ||
    udt === 'float8'
  ) {
    expr = buildNumericExpression(col, distribution, mustBeUnique);
  } else if (dt === 'boolean' || udt === 'bool') {
    const lower = col.name.toLowerCase();
    const trueProb =
      lower.includes('deleted') || lower.includes('archived')
        ? distribution === 'skewed'
          ? '0.1'
          : '0.5'
        : distribution === 'skewed'
          ? '0.85'
          : '0.5';
    expr = `(random() < ${trueProb})`;
  } else if (dt === 'uuid' || udt === 'uuid') {
    expr = `md5(${sqlLiteral(`${table.qualifiedName}:${col.name}:`)} || g.i::text)::uuid`;
  } else if (dt === 'jsonb' || udt === 'jsonb') {
    const sources = `ARRAY['web', 'api', 'mobile', 'worker']`;
    const priorities = `ARRAY['low', 'normal', 'high']`;
    expr = `jsonb_build_object('source', (${sources})[${arrayPickIndexExpr(4, distribution)}], 'priority', (${priorities})[${arrayPickIndexExpr(3, distribution)}], 'version', 1 + (g.i % 4), 'seq', g.i)`;
  } else if (dt === 'json' || udt === 'json') {
    const sources = `ARRAY['web', 'api', 'mobile', 'worker']`;
    expr = `json_build_object('source', (${sources})[${arrayPickIndexExpr(4, distribution)}], 'version', 1 + (g.i % 4), 'seq', g.i)`;
  } else if (
    dt === 'date' ||
    dt.startsWith('timestamp') ||
    udt === 'date' ||
    udt === 'timestamp' ||
    udt === 'timestamptz'
  ) {
    expr = buildTimestampExpression(col, distribution, mustBeUnique);
  } else if (dt === 'inet' || udt === 'inet') {
    expr = `('10.' || ((g.i / 65025) % 250) || '.' || ((g.i / 255) % 250) || '.' || (1 + (g.i % 254)))::inet`;
  } else if (dt === 'bytea' || udt === 'bytea') {
    expr = `decode(md5(g.i::text), 'hex')`;
  } else if (dt === 'array' || udt.startsWith('_')) {
    if (udt === '_int4' || udt === '_int8' || udt === '_int2') {
      expr = `ARRAY[1 + (g.i % 10), 1 + ((g.i + 3) % 10)]`;
    } else {
      expr = `ARRAY['tag_' || (1 + (g.i % 6))]`;
    }
  } else {
    // text, character varying, character, citext, etc.
    expr = buildTextExpression(table, col, distribution, mustBeUnique);
  }

  // Apply NULL ratio to nullable non-unique, non-PK columns
  if (col.nullable && !mustBeUnique && !col.isPrimaryKey && nullRatio > 0) {
    return `CASE WHEN random() < ${nullRatio} THEN NULL ELSE (${expr}) END`;
  }

  return expr;
}

function isAutoSequenceColumn(col: SandboxColumn): boolean {
  if (col.isIdentity) return true;
  if (col.defaultValue && /^\s*nextval\s*\(/i.test(col.defaultValue)) {
    return true;
  }
  return false;
}

/**
 * Generate a complete set-based PostgreSQL synthesis plan for all tables in the schema.
 */
export function buildSynthesizePlan(
  tables: SandboxTable[],
  options: SynthesizeOptions
): SynthesizeExecutionPlan {
  const { ordered, warnings: topoWarnings } = topologicalSortTables(tables);
  const warnings = [...topoWarnings];

  const byQualified = new Map<string, SandboxTable>();
  for (const tbl of tables) {
    byQualified.set(tbl.qualifiedName, tbl);
  }

  // Truncate in reverse topological order so FK constraints are respected cleanly
  const reverseNames = [...ordered]
    .reverse()
    .map((t) => quoteQualified(t.schema, t.name));
  const truncateSql =
    reverseNames.length > 0
      ? `TRUNCATE TABLE ${reverseNames.join(', ')} RESTART IDENTITY CASCADE;`
      : '';

  const tablePlans: TableSynthPlan[] = [];
  let totalTargetRows = 0;
  const generatedTables = new Set<string>();

  for (const tbl of ordered) {
    const requestedCount =
      options.rowCounts[tbl.qualifiedName] ??
      options.rowCounts[tbl.name] ??
      10_000;
    const rowCount = Math.max(0, Math.min(Math.floor(requestedCount), 500_000));
    const tblWarnings: string[] = [];

    if (rowCount === 0) {
      tablePlans.push({
        qualifiedName: tbl.qualifiedName,
        schema: tbl.schema,
        name: tbl.name,
        rowCount: 0,
        insertSql: '',
        postInsertSql: [],
        analyzeSql: `ANALYZE ${quoteQualified(tbl.schema, tbl.name)};`,
        warnings: [],
      });
      generatedTables.add(tbl.qualifiedName);
      continue;
    }

    totalTargetRows += rowCount;

    // Map FK per column
    const fkByColumn = new Map<string, SandboxForeignKey>();
    for (const fk of tbl.foreignKeys) {
      if (!fkByColumn.has(fk.columnName)) {
        fkByColumn.set(fk.columnName, fk);
      }
    }

    // Determine which columns belong to single-column or multi-column unique constraints
    const uniqueColumnSet = new Set<string>();
    for (const col of tbl.columns) {
      if (col.isPrimaryKey || col.isUnique) {
        uniqueColumnSet.add(col.name);
      }
    }
    for (const grp of tbl.uniqueColumnGroups) {
      // Marking the last non-FK column (or first column) in composite unique group ensures uniqueness
      if (grp.length > 0) {
        const nonFk = grp.find((c) => !fkByColumn.has(c)) ?? grp[0];
        uniqueColumnSet.add(nonFk);
      }
    }

    // Separate self-referencing FKs from parent FKs
    const selfRefFks: SandboxForeignKey[] = [];
    const parentFkCtes: { alias: string; fk: SandboxForeignKey }[] = [];
    const fkAliasByColumn = new Map<string, string>();

    for (const [colName, fk] of fkByColumn.entries()) {
      const parentKey = qualifyTableName(fk.referencedSchema, fk.referencedTable);
      if (parentKey === tbl.qualifiedName) {
        selfRefFks.push(fk);
      } else if (byQualified.has(parentKey) && generatedTables.has(parentKey)) {
        const alias = `_fk_${parentFkCtes.length}`;
        parentFkCtes.push({ alias, fk });
        fkAliasByColumn.set(colName, alias);
      }
    }

    const hasNonNullSelfRefFk = selfRefFks.some((fk) => {
      const col = tbl.columns.find((c) => c.name === fk.columnName);
      return col && !col.nullable;
    });

    // Pick insertable columns
    const insertableCols = tbl.columns.filter((col) => {
      if (col.isGenerated) return false;
      // Omit auto-increment identity/serial columns unless we need explicit PKs
      // or the table has no other columns
      if (
        isAutoSequenceColumn(col) &&
        !hasNonNullSelfRefFk &&
        tbl.columns.filter((c) => !c.isGenerated).length > 1
      ) {
        return false;
      }
      return true;
    });

    const usesOverridingSystem = insertableCols.some(
      (c) => c.isIdentity && c.identityGeneration === 'ALWAYS'
    );

    const colNamesSql = insertableCols.map((c) => quoteIdent(c.name)).join(', ');
    const selectExprs: string[] = [];

    for (const col of insertableCols) {
      const fk = fkByColumn.get(col.name);
      const mustBeUnique = uniqueColumnSet.has(col.name);

      if (fk) {
        const parentKey = qualifyTableName(fk.referencedSchema, fk.referencedTable);

        // Self-referencing FK
        if (parentKey === tbl.qualifiedName) {
          if (col.nullable) {
            selectExprs.push(`NULL::${col.formattedType}`);
          } else {
            // Non-null self-reference: reference own generated PK on pass 1
            selectExprs.push(`g.i::${col.formattedType}`);
            tblWarnings.push(
              `Self-referencing NOT NULL foreign key ${tbl.name}.${col.name} initialized to self ID.`
            );
          }
          continue;
        }

        // Parent table FK
        const alias = fkAliasByColumn.get(col.name);
        if (alias && generatedTables.has(parentKey)) {
          const idxExpr = mustBeUnique
            ? `1 + ((g.i - 1) % GREATEST(${alias}.cnt, 1))`
            : options.distribution === 'skewed'
              ? `1 + LEAST(GREATEST(${alias}.cnt - 1, 0), FLOOR(POWER(random(), 7.0) * ${alias}.cnt)::int)`
              : `1 + LEAST(GREATEST(${alias}.cnt - 1, 0), FLOOR(random() * ${alias}.cnt)::int)`;

          const pickExpr = `${alias}.arr[${idxExpr}]`;
          if (col.nullable && !mustBeUnique && options.nullRatio > 0) {
            selectExprs.push(
              `CASE WHEN ${alias}.cnt = 0 OR random() < ${options.nullRatio} THEN NULL ELSE ${pickExpr} END`
            );
          } else {
            selectExprs.push(pickExpr);
          }
          continue;
        }

        // Unresolved parent (e.g. broken cycle)
        if (col.nullable) {
          selectExprs.push(`NULL::${col.formattedType}`);
          continue;
        }
      }

      selectExprs.push(
        buildColumnValueExpression(
          tbl,
          col,
          options.distribution,
          options.nullRatio,
          mustBeUnique
        )
      );
    }

    // Build CTEs for parent FK sampling
    const cteClauses = parentFkCtes.map(({ alias, fk }) => {
      const parentTableSql = quoteQualified(fk.referencedSchema, fk.referencedTable);
      const refColSql = quoteIdent(fk.referencedColumn);
      return `${alias} AS (SELECT array_agg(${refColSql}) AS arr, count(*)::int AS cnt FROM ${parentTableSql})`;
    });

    const withPrefix =
      cteClauses.length > 0 ? `WITH ${cteClauses.join(',\n')}\n` : '';
    const crossJoins =
      parentFkCtes.length > 0
        ? parentFkCtes.map(({ alias }) => `CROSS JOIN ${alias}`).join('\n')
        : '';

    const overridingClause = usesOverridingSystem
      ? ' OVERRIDING SYSTEM VALUE'
      : '';

    const insertSql = `${withPrefix}INSERT INTO ${quoteQualified(tbl.schema, tbl.name)} (${colNamesSql})${overridingClause}
SELECT
  ${selectExprs.join(',\n  ')}
FROM generate_series(1, ${rowCount}) AS g(i)${crossJoins ? '\n' + crossJoins : ''};`;

    // Second-pass UPDATE for nullable self-referencing FKs
    const postInsertSql: string[] = [];
    for (const selfFk of selfRefFks) {
      const col = tbl.columns.find((c) => c.name === selfFk.columnName);
      if (!col || !col.nullable) continue;

      const refColSql = quoteIdent(selfFk.referencedColumn);
      const fkColSql = quoteIdent(selfFk.columnName);
      const tblSql = quoteQualified(tbl.schema, tbl.name);
      const effectiveNullProb = Math.max(0.2, options.nullRatio);
      const idxExpr =
        options.distribution === 'skewed'
          ? `1 + LEAST(_self_parents.cnt - 1, FLOOR(POWER(random(), 4.0) * _self_parents.cnt)::int)`
          : `1 + LEAST(_self_parents.cnt - 1, FLOOR(random() * _self_parents.cnt)::int)`;

      postInsertSql.push(`WITH _self_parents AS (
  SELECT array_agg(pk) AS arr, count(*)::int AS cnt
  FROM (
    SELECT ${refColSql} AS pk
    FROM ${tblSql}
    ORDER BY ${refColSql}
    LIMIT GREATEST(1, CEIL(${rowCount} * 0.2)::int)
  ) _sub
)
UPDATE ${tblSql} AS t
SET ${fkColSql} = CASE
  WHEN _self_parents.cnt = 0 OR random() < ${effectiveNullProb} THEN NULL
  ELSE NULLIF(_self_parents.arr[${idxExpr}], t.${refColSql})
END
FROM _self_parents;`);
    }

    tablePlans.push({
      qualifiedName: tbl.qualifiedName,
      schema: tbl.schema,
      name: tbl.name,
      rowCount,
      insertSql,
      postInsertSql,
      analyzeSql: `ANALYZE ${quoteQualified(tbl.schema, tbl.name)};`,
      warnings: tblWarnings,
    });

    generatedTables.add(tbl.qualifiedName);
    warnings.push(...tblWarnings);
  }

  if (totalTargetRows > SOFT_ROW_GUARDRAIL) {
    warnings.push(
      `Total target rows (${totalTargetRows.toLocaleString('en-US')}) exceeds the ${SOFT_ROW_GUARDRAIL.toLocaleString('en-US')}-row browser memory guideline. Generation and queries may take longer in WASM.`
    );
  }

  return {
    orderedTables: ordered.map((t) => t.qualifiedName),
    truncateSql,
    tablePlans,
    totalTargetRows,
    warnings,
  };
}
