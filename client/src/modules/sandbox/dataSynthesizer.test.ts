import { describe, expect, it } from 'vitest';
import {
  buildColumnValueExpression,
  buildSynthesizePlan,
  computeDefaultRowCounts,
  SOFT_ROW_GUARDRAIL,
  topologicalSortTables,
} from './dataSynthesizer';
import type { SandboxColumn, SandboxTable } from './types';

function makeColumn(overrides: Partial<SandboxColumn> & { name: string }): SandboxColumn {
  return {
    dataType: 'text',
    udtName: 'text',
    formattedType: 'text',
    nullable: false,
    defaultValue: null,
    isIdentity: false,
    identityGeneration: null,
    isGenerated: false,
    isPrimaryKey: false,
    isUnique: false,
    maxLength: null,
    numericPrecision: null,
    numericScale: null,
    enumValues: null,
    ...overrides,
  };
}

function makeTable(
  name: string,
  columns: SandboxColumn[],
  foreignKeys: SandboxTable['foreignKeys'] = [],
  extras: Partial<SandboxTable> = {}
): SandboxTable {
  return {
    schema: 'public',
    name,
    qualifiedName: `public.${name}`,
    rowCount: 0,
    totalSizeBytes: 0,
    totalSizePretty: '0 bytes',
    tableSizePretty: '0 bytes',
    indexSizePretty: '0 bytes',
    columns,
    primaryKeyColumns: columns.filter((c) => c.isPrimaryKey).map((c) => c.name),
    foreignKeys,
    uniqueColumnGroups: [],
    checkConstraints: [],
    indexes: [],
    ...extras,
  };
}

describe('dataSynthesizer', () => {
  it('topologically sorts parent tables before child tables based on FK dependencies', () => {
    const journalEntries = makeTable(
      'journal_entries',
      [
        makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('je_id_seq'::regclass)" }),
        makeColumn({ name: 'transaction_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint' }),
        makeColumn({ name: 'account_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint' }),
      ],
      [
        { constraintName: 'fk_je_tx', columnName: 'transaction_id', referencedSchema: 'public', referencedTable: 'transactions', referencedColumn: 'id' },
        { constraintName: 'fk_je_acct', columnName: 'account_id', referencedSchema: 'public', referencedTable: 'accounts', referencedColumn: 'id' },
      ]
    );

    const transactions = makeTable(
      'transactions',
      [
        makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('tx_id_seq'::regclass)" }),
        makeColumn({ name: 'account_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint' }),
      ],
      [
        { constraintName: 'fk_tx_acct', columnName: 'account_id', referencedSchema: 'public', referencedTable: 'accounts', referencedColumn: 'id' },
      ]
    );

    const accounts = makeTable('accounts', [
      makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('acct_id_seq'::regclass)" }),
      makeColumn({ name: 'account_code', isUnique: true }),
    ]);

    // Pass in reverse dependency order intentionally
    const sorted = topologicalSortTables([journalEntries, transactions, accounts]);

    expect(sorted.warnings).toEqual([]);
    expect(sorted.ordered.map((t) => t.name)).toEqual([
      'accounts',
      'transactions',
      'journal_entries',
    ]);

    const defaults = computeDefaultRowCounts([journalEntries, transactions, accounts]);
    expect(defaults['public.accounts']).toBe(2000);
    expect(defaults['public.transactions']).toBe(5000);
    expect(defaults['public.journal_entries']).toBe(30000);
  });

  it('handles nullable self-referencing foreign keys safely in a second pass', () => {
    const employees = makeTable(
      'employees',
      [
        makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('emp_id_seq'::regclass)" }),
        makeColumn({ name: 'manager_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', nullable: true }),
        makeColumn({ name: 'email' }),
      ],
      [
        { constraintName: 'fk_emp_mgr', columnName: 'manager_id', referencedSchema: 'public', referencedTable: 'employees', referencedColumn: 'id' },
      ]
    );

    const plan = buildSynthesizePlan([employees], {
      rowCounts: { 'public.employees': 1000 },
      distribution: 'skewed',
      nullRatio: 0.1,
    });

    expect(plan.orderedTables).toEqual(['public.employees']);
    expect(plan.tablePlans).toHaveLength(1);
    const empPlan = plan.tablePlans[0];
    expect(empPlan.insertSql).toContain('NULL::bigint');
    expect(empPlan.postInsertSql).toHaveLength(1);
    expect(empPlan.postInsertSql[0]).toContain('UPDATE "public"."employees" AS t');
    expect(empPlan.postInsertSql[0]).toContain('NULLIF(');
    expect(empPlan.analyzeSql).toBe('VACUUM ANALYZE "public"."employees";');
  });

  it('generates distinct power-law skewed vs uniform SQL expressions and applies NULL ratio', () => {
    const parent = makeTable('tenants', [
      makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('t_seq'::regclass)" }),
      makeColumn({ name: 'slug', isUnique: true }),
    ]);

    const child = makeTable(
      'events',
      [
        makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('e_seq'::regclass)" }),
        makeColumn({ name: 'tenant_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint' }),
        makeColumn({ name: 'status' }),
        makeColumn({ name: 'memo', nullable: true }),
      ],
      [
        { constraintName: 'fk_ev_t', columnName: 'tenant_id', referencedSchema: 'public', referencedTable: 'tenants', referencedColumn: 'id' },
      ]
    );

    const skewedPlan = buildSynthesizePlan([child, parent], {
      rowCounts: { 'public.tenants': 500, 'public.events': 10000 },
      distribution: 'skewed',
      nullRatio: 0.3,
    });

    const uniformPlan = buildSynthesizePlan([child, parent], {
      rowCounts: { 'public.tenants': 500, 'public.events': 10000 },
      distribution: 'uniform',
      nullRatio: 0,
    });

    const skewedEvents = skewedPlan.tablePlans[1];
    const uniformEvents = uniformPlan.tablePlans[1];

    // Skewed plan uses POWER(random(), ...) for FK and status
    expect(skewedEvents.insertSql).toContain('POWER(random(), 7.0)');
    expect(skewedEvents.insertSql).toContain('POWER(random(), 3.5)');
    expect(skewedEvents.insertSql).toContain('WHEN random() < 0.3 THEN NULL');

    // Uniform plan uses plain random() and no NULL wrapper
    expect(uniformEvents.insertSql).not.toContain('POWER(random()');
    expect(uniformEvents.insertSql).not.toContain('THEN NULL');
    expect(uniformEvents.insertSql).toContain('CROSS JOIN _fk_0');
  });

  it('maps Postgres column types accurately with column-name hints and constraints', () => {
    const tbl = makeTable(
      'mixed_types',
      [
        makeColumn({ name: 'id', dataType: 'uuid', udtName: 'uuid', formattedType: 'uuid', isPrimaryKey: true }),
        makeColumn({ name: 'email', dataType: 'character varying', udtName: 'varchar', formattedType: 'character varying(120)', maxLength: 120 }),
        makeColumn({ name: 'amount', dataType: 'numeric', udtName: 'numeric', formattedType: 'numeric(10,2)', numericPrecision: 10, numericScale: 2 }),
        makeColumn({ name: 'is_active', dataType: 'boolean', udtName: 'bool', formattedType: 'boolean' }),
        makeColumn({ name: 'occurred_at', dataType: 'timestamp with time zone', udtName: 'timestamptz', formattedType: 'timestamp with time zone' }),
        makeColumn({ name: 'birth_date', dataType: 'date', udtName: 'date', formattedType: 'date' }),
        makeColumn({ name: 'metadata', dataType: 'jsonb', udtName: 'jsonb', formattedType: 'jsonb' }),
        makeColumn({ name: 'region', dataType: 'text', udtName: 'text', formattedType: 'text' }),
        makeColumn({ name: 'stage', dataType: 'USER-DEFINED', udtName: 'stage_enum', formattedType: 'stage_enum', enumValues: ['draft', 'live', 'archived'] }),
        makeColumn({ name: 'state', dataType: 'text', udtName: 'text', formattedType: 'text' }),
      ],
      [],
      {
        checkConstraints: [
          { name: 'chk_state', definition: "CHECK ((state = ANY (ARRAY['open'::text, 'closed'::text])))" },
        ],
      }
    );

    const byName = (name: string) => tbl.columns.find((c) => c.name === name)!;

    expect(buildColumnValueExpression(tbl, byName('id'), 'uniform', 0, true)).toContain('::uuid');
    expect(buildColumnValueExpression(tbl, byName('email'), 'uniform', 0, false)).toContain('LEFT(');
    expect(buildColumnValueExpression(tbl, byName('email'), 'uniform', 0, false)).toContain('@');
    expect(buildColumnValueExpression(tbl, byName('amount'), 'uniform', 0, false)).toContain('ROUND(');
    expect(buildColumnValueExpression(tbl, byName('is_active'), 'skewed', 0, false)).toContain('random() < 0.85');
    expect(buildColumnValueExpression(tbl, byName('occurred_at'), 'uniform', 0, false)).toContain('TIMESTAMPTZ');
    expect(buildColumnValueExpression(tbl, byName('birth_date'), 'uniform', 0, false)).toContain("DATE '2023-01-01'");
    expect(buildColumnValueExpression(tbl, byName('metadata'), 'uniform', 0, false)).toContain('jsonb_build_object');
    expect(buildColumnValueExpression(tbl, byName('region'), 'uniform', 0, false)).toContain('us-east');
    expect(buildColumnValueExpression(tbl, byName('stage'), 'uniform', 0, false)).toContain('::stage_enum');
    expect(buildColumnValueExpression(tbl, byName('state'), 'uniform', 0, false)).toContain("'open', 'closed'");
  });

  it('emits a soft guardrail warning when total target rows exceed 150,000', () => {
    const tbl = makeTable('big_events', [
      makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('s'::regclass)" }),
      makeColumn({ name: 'status' }),
    ]);

    const plan = buildSynthesizePlan([tbl], {
      rowCounts: { 'public.big_events': SOFT_ROW_GUARDRAIL + 10_000 },
      distribution: 'uniform',
      nullRatio: 0,
    });

    expect(plan.totalTargetRows).toBe(SOFT_ROW_GUARDRAIL + 10_000);
    expect(plan.warnings.some((w) => w.includes('150,000'))).toBe(true);
  });

  it('samples composite FKs from a single shared parent CTE row index', () => {
    const parent = makeTable('tenant_users', [
      makeColumn({ name: 'tenant_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true }),
      makeColumn({ name: 'user_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true }),
    ]);
    parent.primaryKeyColumns = ['tenant_id', 'user_id'];

    const child = makeTable(
      'audit_logs',
      [
        makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('s'::regclass)" }),
        makeColumn({ name: 'tenant_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint' }),
        makeColumn({ name: 'user_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint' }),
      ],
      [
        { constraintName: 'fk_audit_tu', columnName: 'tenant_id', referencedSchema: 'public', referencedTable: 'tenant_users', referencedColumn: 'tenant_id' },
        { constraintName: 'fk_audit_tu', columnName: 'user_id', referencedSchema: 'public', referencedTable: 'tenant_users', referencedColumn: 'user_id' },
      ]
    );

    const plan = buildSynthesizePlan([child, parent], {
      rowCounts: { 'public.tenant_users': 100, 'public.audit_logs': 500 },
      distribution: 'skewed',
      nullRatio: 0,
    });

    const childPlan = plan.tablePlans[1];
    expect(childPlan.insertSql).toContain('array_agg("tenant_id" ORDER BY ctid) AS arr_0');
    expect(childPlan.insertSql).toContain('array_agg("user_id" ORDER BY ctid) AS arr_1');
    expect(childPlan.insertSql).toContain('_fk_0.arr_0[g._fk_0_idx]');
    expect(childPlan.insertSql).toContain('_fk_0.arr_1[g._fk_0_idx]');
  });

  it('handles composite PK join tables, UNIQUE FKs, and 0-row parent tables safely', () => {
    const orgs = makeTable('orgs', [
      makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('o'::regclass)" }),
      makeColumn({ name: 'name' }),
    ]);
    const users = makeTable('users', [
      makeColumn({ name: 'id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true, defaultValue: "nextval('u'::regclass)" }),
      makeColumn({ name: 'email' }),
    ]);
    const memberships = makeTable(
      'memberships',
      [
        makeColumn({ name: 'org_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true }),
        makeColumn({ name: 'user_id', dataType: 'bigint', udtName: 'int8', formattedType: 'bigint', isPrimaryKey: true }),
      ],
      [
        { constraintName: 'fk_m_org', columnName: 'org_id', referencedSchema: 'public', referencedTable: 'orgs', referencedColumn: 'id' },
        { constraintName: 'fk_m_user', columnName: 'user_id', referencedSchema: 'public', referencedTable: 'users', referencedColumn: 'id' },
      ]
    );
    memberships.primaryKeyColumns = ['org_id', 'user_id'];

    const plan = buildSynthesizePlan([memberships, orgs, users], {
      rowCounts: { 'public.orgs': 10, 'public.users': 20, 'public.memberships': 500 },
      distribution: 'skewed',
      nullRatio: 0,
    });

    const memPlan = plan.tablePlans.find((p) => p.name === 'memberships')!;
    // Clamped to 10 * 20 = 200 Cartesian pairs with mixed-radix indexing + ON CONFLICT DO NOTHING
    expect(memPlan.rowCount).toBe(200);
    expect(memPlan.insertSql).toContain('ON CONFLICT DO NOTHING');
    expect(memPlan.insertSql).toContain('/ 20');

    // Empty parent forces child with NOT NULL FK to 0 rows cleanly
    const zeroPlan = buildSynthesizePlan([memberships, orgs, users], {
      rowCounts: { 'public.orgs': 0, 'public.users': 20, 'public.memberships': 100 },
      distribution: 'uniform',
      nullRatio: 0,
    });
    const zeroMem = zeroPlan.tablePlans.find((p) => p.name === 'memberships')!;
    expect(zeroMem.rowCount).toBe(0);
    expect(zeroMem.insertSql).toBe('');
    expect(zeroMem.warnings.length).toBeGreaterThan(0);
  });

  it('handles NUMERIC(p, p), short UNIQUE VARCHAR(n), non-null self-ref UUID FK, typed arrays, and quoted CHECK constraints', () => {
    const tbl = makeTable(
      'edge_cases',
      [
        makeColumn({ name: 'id', dataType: 'uuid', udtName: 'uuid', formattedType: 'uuid', isPrimaryKey: true }),
        makeColumn({ name: 'parent_id', dataType: 'uuid', udtName: 'uuid', formattedType: 'uuid', nullable: false }),
        makeColumn({ name: 'prob', dataType: 'numeric', udtName: 'numeric', formattedType: 'numeric(4,4)', numericPrecision: 4, numericScale: 4 }),
        makeColumn({ name: 'short_code', dataType: 'character varying', udtName: 'varchar', formattedType: 'character varying(5)', maxLength: 5, isUnique: true }),
        makeColumn({ name: 'tags_uuid', dataType: 'ARRAY', udtName: '_uuid', formattedType: 'uuid[]' }),
        makeColumn({ name: 'Status', dataType: 'text', udtName: 'text', formattedType: 'text' }),
        makeColumn({ name: 'mac', dataType: 'macaddr', udtName: 'macaddr', formattedType: 'macaddr' }),
        makeColumn({ name: 'dur', dataType: 'interval', udtName: 'interval', formattedType: 'interval' }),
      ],
      [
        { constraintName: 'fk_self_uuid', columnName: 'parent_id', referencedSchema: 'public', referencedTable: 'edge_cases', referencedColumn: 'id' },
      ],
      {
        checkConstraints: [
          { name: 'chk_status', definition: 'CHECK (("Status" = ANY (ARRAY[\'open\'::text, \'closed\'::text])))' },
        ],
      }
    );

    const byName = (name: string) => tbl.columns.find((c) => c.name === name)!;

    // NUMERIC(4,4) must stay strictly < 1.0 (no `1 +` integer part)
    const probExpr = buildColumnValueExpression(tbl, byName('prob'), 'uniform', 0, false);
    expect(probExpr).toContain('0.9999');
    expect(probExpr).not.toContain('1 +');

    // Short UNIQUE VARCHAR(5) must keep the varying counter digits
    const shortExpr = buildColumnValueExpression(tbl, byName('short_code'), 'uniform', 0, true);
    expect(shortExpr).toContain('RIGHT(LPAD(g.i::text, 5');

    // Typed uuid[] array
    expect(buildColumnValueExpression(tbl, byName('tags_uuid'), 'uniform', 0, false)).toContain('::uuid]');

    // Quoted mixed-case CHECK constraint
    expect(buildColumnValueExpression(tbl, byName('Status'), 'uniform', 0, false)).toContain("'open', 'closed'");

    // macaddr and interval
    expect(buildColumnValueExpression(tbl, byName('mac'), 'uniform', 0, false)).toContain('::macaddr');
    expect(buildColumnValueExpression(tbl, byName('dur'), 'uniform', 0, false)).toContain('::interval');

    // Non-null self-referencing UUID FK must reuse UUID md5 expression, never g.i::uuid
    const plan = buildSynthesizePlan([tbl], {
      rowCounts: { 'public.edge_cases': 50 },
      distribution: 'uniform',
      nullRatio: 0,
    });
    expect(plan.tablePlans[0].insertSql).not.toContain('g.i::uuid');
    expect(plan.tablePlans[0].insertSql).toContain('::uuid');
  });
});
