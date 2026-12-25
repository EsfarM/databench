import type {
  DistributionMode,
  SandboxColumn,
  SandboxForeignKeyGroup,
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
 * Derive grouped foreign key constraints (supporting both single-column and composite FKs).
 */
export function getForeignKeyGroups(tbl: SandboxTable): SandboxForeignKeyGroup[] {
  if (tbl.foreignKeyGroups && tbl.foreignKeyGroups.length > 0) {
    return tbl.foreignKeyGroups;
  }

  const map = new Map<string, SandboxForeignKeyGroup>();
  for (const fk of tbl.foreignKeys) {
    let grp = map.get(fk.constraintName);
    if (!grp) {
      grp = {
        constraintName: fk.constraintName,
        columns: [],
        referencedSchema: fk.referencedSchema,
        referencedTable: fk.referencedTable,
        referencedColumns: [],
      };
      map.set(fk.constraintName, grp);
    }
    grp.columns.push(fk.columnName);
    grp.referencedColumns.push(fk.referencedColumn);
  }
  return Array.from(map.values());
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

    // Mutual FK cycle detected: break deterministically preferring a table with a nullable cycle FK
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
      `Circular foreign key detected involving ${chosen}. Breaking cycle deterministically.`
    );
    ordered.push(byName.get(chosen)!);
    remaining.delete(chosen);
  }

  return { ordered, warnings, cycleBrokenEdges };
}

/**
 * Compute sensible default row counts:
 * - Parent / dimension tables referenced by other tables: 2,000 rows
 * - Intermediate tables (both parent and child): 5,000 rows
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

function arrayPickIndexExpr(len: number, distribution: DistributionMode): string {
  if (len <= 1) return '1';
  if (distribution === 'skewed') {
    const exponent = len <= 6 ? '3.5' : '6.5';
    return `1 + LEAST(${len - 1}, FLOOR(POWER(random(), ${exponent}) * ${len})::int)`;
  }
  return `1 + LEAST(${len - 1}, FLOOR(random() * ${len})::int)`;
}

/**
 * Extract allowed string literals from simple CHECK constraints, supporting
 * both unquoted and double-quoted/mixed-case identifiers such as:
 * CHECK (("Status" = ANY (ARRAY['open'::text, 'closed'::text])))
 */
function extractCheckAllowedStrings(
  table: SandboxTable,
  colName: string
): string[] | null {
  const escapedCol = colName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const colBoundary = `(?:^|[^A-Za-z0-9_])"?${escapedCol}"?(?![A-Za-z0-9_])`;

  for (const chk of table.checkConstraints) {
    const def = chk.definition;
    const anyRegex = new RegExp(
      `${colBoundary}\\s*=\\s*ANY\\s*\\(\\s*ARRAY\\s*\\[([^\\]]+)\\]`,
      'i'
    );
    const anyMatch = def.match(anyRegex);
    if (anyMatch) {
      const literals = Array.from(anyMatch[1].matchAll(/'((?:[^']|'')*)'/g)).map((m) =>
        m[1].replace(/''/g, "'")
      );
      if (literals.length > 0) return literals;
    }

    const inRegex = new RegExp(`${colBoundary}\\s+IN\\s*\\(([^)]+)\\)`, 'i');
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
    // When bounded by a short VARCHAR(n)/CHAR(n), never truncate the varying g.i counter
    if (col.maxLength && col.maxLength > 0) {
      if (col.maxLength < 12) {
        return `RIGHT(LPAD(g.i::text, ${col.maxLength}, '0'), ${col.maxLength})`;
      }
      const counterDigits = 8;
      const prefixBudget = col.maxLength - counterDigits - 1;
      if (lower.includes('email') && col.maxLength >= 20) {
        return `LEFT('u' || g.i::text || '@e.test', ${col.maxLength})`;
      }
      const prefix = table.name.slice(0, Math.max(1, Math.min(3, prefixBudget))).toUpperCase();
      return `LEFT('${prefix}-' || LPAD(g.i::text, ${counterDigits}, '0'), ${col.maxLength})`;
    }

    if (lower.includes('email')) {
      return `'user_' || g.i || '@example.test'`;
    }
    if (lower.includes('slug')) {
      return `'org-' || LPAD(g.i::text, 6, '0')`;
    }
    if (lower.includes('tracking')) {
      return `'TRK-' || LPAD(g.i::text, 9, '0')`;
    }
    if (lower.includes('code') || lower.includes('sku')) {
      const prefix = table.name.slice(0, 3).toUpperCase();
      return `'${prefix}-' || LPAD(g.i::text, 7, '0')`;
    }
    return `${sqlLiteral(col.name + '_')} || LPAD(g.i::text, 8, '0')`;
  }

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
  const intDigits = precision - scale;
  const randExpr = distribution === 'skewed' ? 'POWER(random(), 2.5)' : 'random()';

  // Fractional-only NUMERIC(p, p) (e.g. NUMERIC(4, 4) holds values in [0, 0.9999])
  if (intDigits <= 0) {
    const safeScale = Math.max(1, Math.min(scale, 6));
    const denom = Math.pow(10, safeScale);
    if (mustBeUnique) {
      return `ROUND((((g.i - 1) % ${denom})::numeric / ${denom}), ${scale})::numeric(${precision}, ${scale})`;
    }
    const maxFraction = ((denom - 1) / denom).toFixed(safeScale);
    const rawExpr = `ROUND((${randExpr} * ${maxFraction})::numeric, ${scale})`;
    if (col.dataType === 'real' || col.udtName === 'float4') {
      return `(${rawExpr})::real`;
    }
    if (col.dataType === 'double precision' || col.udtName === 'float8') {
      return `(${rawExpr})::double precision`;
    }
    return rawExpr;
  }

  const maxIntegerCap = Math.pow(10, Math.min(intDigits, 6)) - 1;
  const cap = Math.min(5000, maxIntegerCap);

  if (mustBeUnique) {
    const safeMod = Math.max(1, maxIntegerCap);
    return `(1 + ((g.i - 1) % ${safeMod}))::numeric(${precision}, ${scale})`;
  }

  let rangeMax = cap;
  if (lower.includes('fee') || lower.includes('tax') || lower.includes('discount')) {
    rangeMax = Math.min(cap, 45);
  } else if (lower.includes('weight')) {
    rangeMax = Math.min(cap, 50);
  } else if (lower.includes('rate') || lower.includes('ratio') || lower.includes('pct')) {
    rangeMax = Math.min(cap, 100);
  }

  const rawExpr = `ROUND((1 + ${randExpr} * ${Math.max(0, rangeMax - 1)})::numeric, ${scale})`;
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
    return isSmallint ? `(((g.i - 1) % 32000) + 1)::smallint` : `g.i${cast}`;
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

function buildArrayExpression(
  table: SandboxTable,
  col: SandboxColumn,
  distribution: DistributionMode,
  mustBeUnique: boolean
): string {
  const udt = col.udtName.toLowerCase();

  if (col.enumValues && col.enumValues.length > 0) {
    const elemType = col.formattedType.replace(/\[\]$/, '');
    const arrLiteral = `ARRAY[${col.enumValues.map(sqlLiteral).join(', ')}]`;
    const idxExpr = mustBeUnique
      ? `1 + ((g.i - 1) % ${col.enumValues.length})`
      : arrayPickIndexExpr(col.enumValues.length, distribution);
    return `ARRAY[(${arrLiteral})[${idxExpr}]::${elemType}]`;
  }

  if (udt === '_int2') {
    return mustBeUnique
      ? `ARRAY[(((g.i - 1) % 32000) + 1)::smallint]`
      : `ARRAY[(1 + (g.i % 10))::smallint, (1 + ((g.i + 3) % 10))::smallint]`;
  }
  if (udt === '_int4') {
    return mustBeUnique
      ? `ARRAY[g.i::integer]`
      : `ARRAY[(1 + (g.i % 10))::integer, (1 + ((g.i + 3) % 10))::integer]`;
  }
  if (udt === '_int8') {
    return mustBeUnique
      ? `ARRAY[g.i::bigint]`
      : `ARRAY[(1 + (g.i % 10))::bigint, (1 + ((g.i + 3) % 10))::bigint]`;
  }
  if (udt === '_uuid') {
    return `ARRAY[md5(${sqlLiteral(`${table.qualifiedName}:${col.name}:`)} || g.i::text)::uuid]`;
  }
  if (udt === '_numeric') {
    return mustBeUnique
      ? `ARRAY[g.i::numeric]`
      : `ARRAY[ROUND((1 + random() * 100)::numeric, 2)]`;
  }
  if (udt === '_float4') {
    return mustBeUnique
      ? `ARRAY[g.i::real]`
      : `ARRAY[(1 + random() * 100)::real]`;
  }
  if (udt === '_float8') {
    return mustBeUnique
      ? `ARRAY[g.i::double precision]`
      : `ARRAY[(1 + random() * 100)::double precision]`;
  }
  if (udt === '_bool') {
    return `ARRAY[(random() < 0.5)]`;
  }
  if (udt === '_date') {
    return `ARRAY[(DATE '2023-01-01' + (g.i % 1095)::int)]`;
  }
  if (udt === '_timestamp') {
    return `ARRAY[(TIMESTAMP '2023-01-01 00:00:00' + ((g.i % 86400)::text || ' seconds')::interval)]`;
  }
  if (udt === '_timestamptz') {
    return `ARRAY[(TIMESTAMPTZ '2023-01-01 00:00:00+00' + ((g.i % 86400)::text || ' seconds')::interval)]`;
  }

  if (mustBeUnique) {
    return `ARRAY['tag_' || g.i::text]`;
  }
  return `ARRAY['tag_' || (1 + (g.i % 6))]`;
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

  if (dt === 'array' || udt.startsWith('_')) {
    expr = buildArrayExpression(table, col, distribution, mustBeUnique);
  } else if (col.enumValues && col.enumValues.length > 0) {
    const arrLiteral = `ARRAY[${col.enumValues.map(sqlLiteral).join(', ')}]`;
    const idxExpr = mustBeUnique
      ? `1 + ((g.i - 1) % ${col.enumValues.length})`
      : arrayPickIndexExpr(col.enumValues.length, distribution);
    expr = `(${arrLiteral})[${idxExpr}]::${col.formattedType}`;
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
  } else if (dt === 'money' || udt === 'money') {
    expr = mustBeUnique
      ? `(g.i::numeric)::money`
      : `ROUND((1 + random() * 500)::numeric, 2)::money`;
  } else if (dt === 'boolean' || udt === 'bool') {
    if (mustBeUnique) {
      expr = `(g.i % 2 = 0)`;
    } else {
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
    }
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
  } else if (dt.startsWith('time') || udt === 'time' || udt === 'timetz') {
    const isTz = dt.includes('with time zone') || udt === 'timetz';
    const baseExpr = `(TIME '00:00:00' + (((g.i * 17) % 86400)::text || ' seconds')::interval)`;
    expr = isTz ? `(${baseExpr})::timetz` : baseExpr;
  } else if (dt === 'interval' || udt === 'interval') {
    expr = `((1 + (g.i % 1440))::text || ' minutes')::interval`;
  } else if (dt === 'inet' || udt === 'inet') {
    expr = `('10.' || ((g.i / 65025) % 250) || '.' || ((g.i / 255) % 250) || '.' || (1 + (g.i % 254)))::inet`;
  } else if (dt === 'cidr' || udt === 'cidr') {
    expr = `('10.' || ((g.i / 255) % 250) || '.' || (g.i % 250) || '.0/24')::cidr`;
  } else if (dt === 'macaddr' || udt === 'macaddr') {
    expr = `('02:00:00:' || LPAD(to_hex((g.i / 65536) % 256), 2, '0') || ':' || LPAD(to_hex((g.i / 256) % 256), 2, '0') || ':' || LPAD(to_hex(g.i % 256), 2, '0'))::macaddr`;
  } else if (dt === 'tsvector' || udt === 'tsvector') {
    expr = `to_tsvector('english', ${sqlLiteral(table.name + ' ')} || g.i::text)`;
  } else if (udt === 'int4range') {
    expr = `int4range(g.i::integer, (g.i + 10)::integer)`;
  } else if (udt === 'int8range') {
    expr = `int8range(g.i::bigint, (g.i + 10)::bigint)`;
  } else if (udt === 'daterange') {
    expr = `daterange(DATE '2023-01-01' + (g.i % 1000)::int, DATE '2023-01-01' + (g.i % 1000)::int + 7)`;
  } else if (udt === 'tstzrange') {
    expr = `tstzrange(TIMESTAMPTZ '2023-01-01 00:00:00+00' + (g.i::text || ' minutes')::interval, TIMESTAMPTZ '2023-01-01 00:00:00+00' + ((g.i + 60)::text || ' minutes')::interval)`;
  } else if (dt === 'bytea' || udt === 'bytea') {
    expr = `decode(md5(g.i::text), 'hex')`;
  } else {
    expr = buildTextExpression(table, col, distribution, mustBeUnique);
  }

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

  const reverseNames = [...ordered]
    .reverse()
    .map((t) => quoteQualified(t.schema, t.name));
  const truncateSql =
    reverseNames.length > 0
      ? `TRUNCATE TABLE ${reverseNames.join(', ')} RESTART IDENTITY CASCADE;`
      : '';

  const tablePlans: TableSynthPlan[] = [];
  let totalTargetRows = 0;
  const generatedRowCounts = new Map<string, number>();

  for (const tbl of ordered) {
    const requestedCount =
      options.rowCounts[tbl.qualifiedName] ??
      options.rowCounts[tbl.name] ??
      10_000;
    let rowCount = Math.max(0, Math.min(Math.floor(requestedCount), 500_000));
    const tblWarnings: string[] = [];

    const fkGroups = getForeignKeyGroups(tbl);

    // Map each column to its owning FK group + ordinal position within that group
    const fkLookupByCol = new Map<
      string,
      { group: SandboxForeignKeyGroup; pos: number }
    >();
    for (const grp of fkGroups) {
      for (let pos = 0; pos < grp.columns.length; pos += 1) {
        const colName = grp.columns[pos];
        if (!fkLookupByCol.has(colName)) {
          fkLookupByCol.set(colName, { group: grp, pos });
        }
      }
    }

    // Separate self-ref FK groups from parent FK groups
    const selfRefGroups: SandboxForeignKeyGroup[] = [];
    const parentFkGroups: { alias: string; group: SandboxForeignKeyGroup }[] = [];
    const groupAliasMap = new Map<string, string>();
    let blockedByEmptyOrCyclicParent = false;

    for (const grp of fkGroups) {
      const parentKey = qualifyTableName(grp.referencedSchema, grp.referencedTable);
      if (parentKey === tbl.qualifiedName) {
        selfRefGroups.push(grp);
        continue;
      }

      if (!byQualified.has(parentKey)) {
        continue;
      }

      const parentRows = generatedRowCounts.get(parentKey);
      const hasNotNullCol = grp.columns.some((colName) => {
        const col = tbl.columns.find((c) => c.name === colName);
        return col && !col.nullable;
      });

      if (parentRows === undefined) {
        // Unresolved parent due to broken cycle
        if (hasNotNullCol && rowCount > 0) {
          tblWarnings.push(
            `Skipped ${tbl.name} because NOT NULL foreign key (${grp.columns.join(', ')}) references cyclic table ${parentKey} which has not been seeded yet.`
          );
          blockedByEmptyOrCyclicParent = true;
        }
        continue;
      }

      if (parentRows === 0) {
        if (hasNotNullCol && rowCount > 0) {
          tblWarnings.push(
            `Set ${tbl.name} to 0 rows because NOT NULL foreign key (${grp.columns.join(', ')}) references empty parent table ${parentKey}.`
          );
          blockedByEmptyOrCyclicParent = true;
        }
        continue;
      }

      const alias = `_fk_${parentFkGroups.length}`;
      parentFkGroups.push({ alias, group: grp });
      groupAliasMap.set(grp.constraintName, alias);
    }

    if (blockedByEmptyOrCyclicParent) {
      rowCount = 0;
    }

    // Identify single-column unique constraints and composite PK / unique groups
    const singleUniqueCols = new Set<string>();
    for (const col of tbl.columns) {
      if (col.isUnique) singleUniqueCols.add(col.name);
      if (col.isPrimaryKey && tbl.primaryKeyColumns.length === 1) {
        singleUniqueCols.add(col.name);
      }
    }

    const compositeUniqueGroups: string[][] = [...tbl.uniqueColumnGroups];
    if (tbl.primaryKeyColumns.length > 1) {
      compositeUniqueGroups.push(tbl.primaryKeyColumns);
    }

    // Clamp rowCount for low-cardinality single-column UNIQUE constraints (enums, booleans, 1-to-1 FKs)
    for (const col of tbl.columns) {
      if (!singleUniqueCols.has(col.name)) continue;

      const fkHit = fkLookupByCol.get(col.name);
      if (fkHit && fkHit.group.columns.length === 1) {
        const pKey = qualifyTableName(
          fkHit.group.referencedSchema,
          fkHit.group.referencedTable
        );
        const pRows = generatedRowCounts.get(pKey);
        if (pRows !== undefined && rowCount > pRows) {
          tblWarnings.push(
            `Clamped ${tbl.name} from ${rowCount.toLocaleString('en-US')} to ${pRows.toLocaleString('en-US')} rows to satisfy UNIQUE foreign key ${col.name} -> ${pKey}.`
          );
          rowCount = pRows;
        }
      } else if (col.enumValues && col.enumValues.length > 0 && rowCount > col.enumValues.length) {
        tblWarnings.push(
          `Clamped ${tbl.name} to ${col.enumValues.length} rows to satisfy UNIQUE ENUM column ${col.name}.`
        );
        rowCount = col.enumValues.length;
      } else if (
        (col.dataType.toLowerCase() === 'boolean' || col.udtName.toLowerCase() === 'bool') &&
        rowCount > 2
      ) {
        tblWarnings.push(
          `Clamped ${tbl.name} to 2 rows to satisfy UNIQUE BOOLEAN column ${col.name}.`
        );
        rowCount = 2;
      }
    }

    // Handle composite PK / UNIQUE constraints composed of FK columns (e.g. join table PRIMARY KEY (org_id, user_id))
    const fkIndexOverride = new Map<string, string>();
    for (const grp of compositeUniqueGroups) {
      const fkGroupAliases: { constraintName: string; alias: string; parentRows: number }[] = [];
      let allAreParentFks = true;

      for (const colName of grp) {
        const hit = fkLookupByCol.get(colName);
        if (!hit) {
          allAreParentFks = false;
          break;
        }
        const alias = groupAliasMap.get(hit.group.constraintName);
        const pKey = qualifyTableName(
          hit.group.referencedSchema,
          hit.group.referencedTable
        );
        const pRows = generatedRowCounts.get(pKey) ?? 0;
        if (!alias || pRows === 0) {
          allAreParentFks = false;
          break;
        }
        if (!fkGroupAliases.some((x) => x.constraintName === hit.group.constraintName)) {
          fkGroupAliases.push({
            constraintName: hit.group.constraintName,
            alias,
            parentRows: pRows,
          });
        }
      }

      if (allAreParentFks && fkGroupAliases.length >= 2) {
        // Compute Cartesian product capacity safely
        let capacity = 1;
        for (const item of fkGroupAliases) {
          capacity = Math.min(500_000, capacity * item.parentRows);
        }
        if (rowCount > capacity) {
          tblWarnings.push(
            `Clamped ${tbl.name} from ${rowCount.toLocaleString('en-US')} to ${capacity.toLocaleString('en-US')} rows to fit composite unique key (${grp.join(', ')}).`
          );
          rowCount = capacity;
        }

        // Mixed-radix deterministic indexing across FK groups so every row produces a unique tuple
        let stride = 1;
        for (let k = fkGroupAliases.length - 1; k >= 0; k -= 1) {
          const item = fkGroupAliases[k];
          const expr =
            stride === 1
              ? `1 + ((g.i - 1) % GREATEST(${item.alias}.cnt, 1))`
              : `1 + (((g.i - 1) / ${stride}) % GREATEST(${item.alias}.cnt, 1))`;
          fkIndexOverride.set(item.constraintName, expr);
          stride = Math.min(1_000_000_000, stride * Math.max(1, item.parentRows));
        }
      } else {
        // Non-FK column in composite unique group gets guaranteed uniqueness
        const nonFk = grp.find((c) => !fkLookupByCol.has(c));
        if (nonFk) {
          singleUniqueCols.add(nonFk);
        }
      }
    }

    if (rowCount === 0) {
      tablePlans.push({
        qualifiedName: tbl.qualifiedName,
        schema: tbl.schema,
        name: tbl.name,
        rowCount: 0,
        insertSql: '',
        postInsertSql: [],
        analyzeSql: `VACUUM ANALYZE ${quoteQualified(tbl.schema, tbl.name)};`,
        warnings: tblWarnings,
      });
      generatedRowCounts.set(tbl.qualifiedName, 0);
      warnings.push(...tblWarnings);
      continue;
    }

    totalTargetRows += rowCount;

    const hasNonNullSelfRefFk = selfRefGroups.some((grp) =>
      grp.columns.some((colName) => {
        const col = tbl.columns.find((c) => c.name === colName);
        return col && !col.nullable;
      })
    );

    // Pick insertable columns
    const insertableCols = tbl.columns.filter((col) => {
      if (col.isGenerated) return false;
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

    // Precompute non-FK column expressions so non-null self-ref FKs can reuse the exact referenced column expression
    const colExprCache = new Map<string, string>();
    for (const col of insertableCols) {
      if (!fkLookupByCol.has(col.name)) {
        const mustBeUnique = singleUniqueCols.has(col.name);
        colExprCache.set(
          col.name,
          buildColumnValueExpression(
            tbl,
            col,
            options.distribution,
            options.nullRatio,
            mustBeUnique
          )
        );
      }
    }

    // Build shared index pick expression per parent FK group (ensures composite FKs align on exact parent row!)
    const fkGenIndexCols: string[] = [];
    const fkGroupIdxName = new Map<string, string>();

    const fkGroupNullableSet = new Set<string>();

    for (const { alias, group } of parentFkGroups) {
      const idxColName = `${alias}_idx`;
      fkGroupIdxName.set(group.constraintName, idxColName);

      const override = fkIndexOverride.get(group.constraintName);
      const isSingleUniqueFk =
        group.columns.length === 1 && singleUniqueCols.has(group.columns[0]);
      const allColsNullable = group.columns.every((cName) => {
        const col = tbl.columns.find((c) => c.name === cName);
        return Boolean(col?.nullable && !singleUniqueCols.has(cName) && !col.isPrimaryKey);
      });

      const rawIdxExpr = override
        ? override
        : isSingleUniqueFk
          ? `1 + ((g.i - 1) % GREATEST(${alias}.cnt, 1))`
          : options.distribution === 'skewed'
            ? `1 + LEAST(GREATEST(${alias}.cnt - 1, 0), FLOOR(POWER(random(), 7.0) * ${alias}.cnt)::int)`
            : `1 + LEAST(GREATEST(${alias}.cnt - 1, 0), FLOOR(random() * ${alias}.cnt)::int)`;

      const canBeNull = allColsNullable && options.nullRatio > 0;
      if (canBeNull) {
        fkGroupNullableSet.add(group.constraintName);
      }

      const idxExpr = canBeNull
        ? `CASE WHEN ${alias}.cnt = 0 OR random() < ${options.nullRatio} THEN NULL ELSE ${rawIdxExpr} END`
        : rawIdxExpr;

      fkGenIndexCols.push(`${idxExpr} AS ${idxColName}`);
    }

    const colNamesSql = insertableCols.map((c) => quoteIdent(c.name)).join(', ');
    const selectExprs: string[] = [];

    for (const col of insertableCols) {
      const fkHit = fkLookupByCol.get(col.name);

      if (fkHit) {
        const { group, pos } = fkHit;
        const parentKey = qualifyTableName(
          group.referencedSchema,
          group.referencedTable
        );

        // Self-referencing FK
        if (parentKey === tbl.qualifiedName) {
          if (col.nullable) {
            selectExprs.push(`NULL::${col.formattedType}`);
          } else {
            const refColName = group.referencedColumns[pos];
            const refCol = tbl.columns.find((c) => c.name === refColName);
            const refExpr =
              colExprCache.get(refColName) ??
              (refCol
                ? buildColumnValueExpression(
                    tbl,
                    refCol,
                    options.distribution,
                    0,
                    true
                  )
                : `g.i::${col.formattedType}`);
            selectExprs.push(refExpr);
            tblWarnings.push(
              `Self-referencing NOT NULL foreign key ${tbl.name}.${col.name} initialized to self ${refColName}.`
            );
          }
          continue;
        }

        // Parent table FK (single or composite, using shared row index from _gen CTE)
        const alias = groupAliasMap.get(group.constraintName);
        const idxColName = fkGroupIdxName.get(group.constraintName);
        if (alias && idxColName) {
          if (fkGroupNullableSet.has(group.constraintName)) {
            selectExprs.push(
              `CASE WHEN g.${idxColName} IS NULL THEN NULL ELSE ${alias}.arr_${pos}[g.${idxColName}] END`
            );
          } else {
            selectExprs.push(`${alias}.arr_${pos}[g.${idxColName}]`);
          }
          continue;
        }

        // Unresolved nullable FK (e.g. broken cycle or empty parent with nullable FK)
        if (col.nullable) {
          selectExprs.push(`NULL::${col.formattedType}`);
          continue;
        }
      }

      selectExprs.push(
        colExprCache.get(col.name) ??
          buildColumnValueExpression(
            tbl,
            col,
            options.distribution,
            options.nullRatio,
            singleUniqueCols.has(col.name)
          )
      );
    }

    // Build CTEs for parent FK groups (array_agg with deterministic ORDER BY ctid keeps composite columns aligned!)
    const cteClauses = parentFkGroups.map(({ alias, group }) => {
      const parentTableSql = quoteQualified(
        group.referencedSchema,
        group.referencedTable
      );
      const aggCols = group.referencedColumns
        .map(
          (refCol, pos) =>
            `array_agg(${quoteIdent(refCol)} ORDER BY ctid) AS arr_${pos}`
        )
        .join(', ');
      return `${alias} AS (SELECT ${aggCols}, count(*)::int AS cnt FROM ${parentTableSql})`;
    });

    const hasParentFks = parentFkGroups.length > 0;
    const crossJoins = parentFkGroups
      .map(({ alias }) => `CROSS JOIN ${alias}`)
      .join('\n');

    let fromClause: string;
    if (hasParentFks) {
      cteClauses.push(
        `_gen AS (\n  SELECT g.i,\n    ${fkGenIndexCols.join(',\n    ')}\n  FROM generate_series(1, ${rowCount}) AS g(i)\n  ${crossJoins}\n)`
      );
      fromClause = `FROM _gen AS g\n${crossJoins}`;
    } else {
      fromClause = `FROM generate_series(1, ${rowCount}) AS g(i)`;
    }

    const withPrefix =
      cteClauses.length > 0 ? `WITH ${cteClauses.join(',\n')}\n` : '';
    const overridingClause = usesOverridingSystem
      ? ' OVERRIDING SYSTEM VALUE'
      : '';
    const conflictSafety =
      compositeUniqueGroups.length > 0 ? '\nON CONFLICT DO NOTHING' : '';

    const insertSql = `${withPrefix}INSERT INTO ${quoteQualified(tbl.schema, tbl.name)} (${colNamesSql})${overridingClause}
SELECT
  ${selectExprs.join(',\n  ')}
${fromClause}${conflictSafety};`;

    // Second-pass UPDATE for nullable self-referencing FKs
    const postInsertSql: string[] = [];
    for (const selfGrp of selfRefGroups) {
      if (selfGrp.columns.length !== 1) continue;
      const colName = selfGrp.columns[0];
      const refColName = selfGrp.referencedColumns[0];
      const col = tbl.columns.find((c) => c.name === colName);
      if (!col || !col.nullable) continue;

      const refColSql = quoteIdent(refColName);
      const fkColSql = quoteIdent(colName);
      const tblSql = quoteQualified(tbl.schema, tbl.name);
      const effectiveNullProb = Math.max(0.2, options.nullRatio);
      const idxExpr =
        options.distribution === 'skewed'
          ? `1 + LEAST(GREATEST(_self_parents.cnt - 1, 0), FLOOR(POWER(random(), 4.0) * _self_parents.cnt)::int)`
          : `1 + LEAST(GREATEST(_self_parents.cnt - 1, 0), FLOOR(random() * _self_parents.cnt)::int)`;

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
      analyzeSql: `VACUUM ANALYZE ${quoteQualified(tbl.schema, tbl.name)};`,
      warnings: tblWarnings,
    });

    generatedRowCounts.set(tbl.qualifiedName, rowCount);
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
