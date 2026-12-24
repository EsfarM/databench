import { describe, expect, it } from 'vitest';
import {
  parseExplainPlanInput,
  RECOMMENDED_EXPLAIN_COMMAND,
} from './planInputParser';

const SAMPLE_ENVELOPE = {
  Plan: {
    'Node Type': 'Seq Scan',
    'Relation Name': 'orders',
    'Startup Cost': 0.0,
    'Total Cost': 1250.0,
    'Plan Rows': 100,
    'Actual Startup Time': 0.05,
    'Actual Total Time': 24.5,
    'Actual Rows': 2400,
    'Actual Loops': 1,
    Filter: "(status = 'pending')",
    'Rows Removed by Filter': 57600,
    'Shared Hit Blocks': 820,
    'Shared Read Blocks': 180,
  },
  'Planning Time': 0.32,
  'Execution Time': 24.88,
};

describe('planInputParser', () => {
  it('parses a standard PostgreSQL EXPLAIN JSON array', () => {
    const raw = JSON.stringify([SAMPLE_ENVELOPE], null, 2);
    const result = parseExplainPlanInput(raw);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.detectedFormat).toBe('json-array');
    expect(result.hasAnalyzeTiming).toBe(true);
    expect(result.hasBuffers).toBe(true);
    expect(result.plan.executionTimeMs).toBe(24.88);
    expect(result.plan.planningTimeMs).toBe(0.32);
    expect(result.plan.totalSharedHitBlocks).toBe(820);
    expect(result.plan.totalSharedReadBlocks).toBe(180);
    expect(result.plan.root.estimationWarning).toBe(true);
    expect(result.plan.root.estimationRatio).toBe(24);
  });

  it('parses a single EXPLAIN JSON object without outer array brackets', () => {
    const raw = JSON.stringify(SAMPLE_ENVELOPE, null, 2);
    const result = parseExplainPlanInput(raw);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.detectedFormat).toBe('json-object');
    expect(result.plan.root.nodeType).toBe('Seq Scan');
    expect(result.plan.executionTimeMs).toBe(24.88);
  });

  it('auto-cleans raw psql terminal output with QUERY PLAN header, dividers, + continuations, and (1 row) footer', () => {
    const rawPsql = `
                                 QUERY PLAN
---------------------------------------------------------------------------
 [                                                                        +
   {                                                                      +
     "Plan": {                                                            +
       "Node Type": "Index Only Scan",                                    +
       "Relation Name": "orders",                                         +
       "Index Name": "idx_orders_covering",                               +
       "Plan Rows": 100,                                                  +
       "Actual Total Time": 0.65,                                         +
       "Actual Rows": 100,                                                +
       "Actual Loops": 1,                                                 +
       "Heap Fetches": 0,                                                 +
       "Shared Hit Blocks": 12,                                           +
       "Shared Read Blocks": 0                                            +
     },                                                                   +
     "Planning Time": 0.19,                                               +
     "Execution Time": 0.78                                               +
   }                                                                      +
 ]
(1 row)
Time: 1.042 ms
`;

    const result = parseExplainPlanInput(rawPsql);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.detectedFormat).toBe('psql');
    expect(result.plan.executionTimeMs).toBe(0.78);
    expect(result.plan.root.nodeType).toBe('Index Only Scan');
    expect(result.plan.root.heapFetches).toBe(0);
    expect(result.plan.totalSharedHitBlocks).toBe(12);
  });

  it('unescapes DBeaver / CSV double-quoted JSON strings with optional QUERY PLAN header', () => {
    const jsonString = JSON.stringify([SAMPLE_ENVELOPE]);
    const csvDoubled = `"QUERY PLAN"\n"${jsonString.replace(/"/g, '""')}"`;

    const result = parseExplainPlanInput(csvDoubled);
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.detectedFormat).toBe('quoted-csv');
    expect(result.plan.executionTimeMs).toBe(24.88);
    expect(result.plan.root.relationName).toBe('orders');
  });

  it('unescapes JSON-encoded stringified payloads from IDE exports', () => {
    const doubleSerialized = JSON.stringify(JSON.stringify([SAMPLE_ENVELOPE]));
    const result = parseExplainPlanInput(doubleSerialized);

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.detectedFormat).toBe('quoted-csv');
    expect(result.plan.executionTimeMs).toBe(24.88);
  });

  it('rejects plain-text EXPLAIN output with a helpful error and EXPLAIN JSON command hint', () => {
    const plainTextExplain = `
Limit  (cost=4820.15..4820.40 rows=100 width=40) (actual time=176.42..184.18 rows=100 loops=1)
  Buffers: shared hit=1420 read=1840, temp read=576 written=578
  ->  Sort  (cost=4820.15..4882.65 rows=25000 width=40) (actual time=176.41..184.02 rows=100 loops=1)
        Sort Key: created_at DESC
        Sort Method: external merge  Disk: 4608kB
        ->  Seq Scan on orders  (cost=0.00..3125.00 rows=25000 width=40) (actual time=0.08..112.64 rows=24800 loops=1)
Planning Time: 0.420 ms
Execution Time: 184.620 ms
`;

    const result = parseExplainPlanInput(plainTextExplain);
    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.errorCode).toBe('PLAIN_TEXT_EXPLAIN');
    expect(result.error).toContain('plain-text EXPLAIN');
    expect(result.hintCommand).toBe(RECOMMENDED_EXPLAIN_COMMAND);
  });

  it('returns MISSING_PLAN_OBJECT for valid JSON lacking a PostgreSQL Plan', () => {
    const result = parseExplainPlanInput('{"hello": "world"}');
    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.errorCode).toBe('MISSING_PLAN_OBJECT');
  });

  it('returns EMPTY error for blank input', () => {
    const result = parseExplainPlanInput('   \n  ');
    expect(result.ok).toBe(false);
    if (result.ok) return;

    expect(result.errorCode).toBe('EMPTY');
  });

  it('safely rejects structurally malformed Plan trees without throwing', () => {
    const malformedInputs = [
      '{"Plan":{"Node Type":"Seq Scan","Plans":"oops"}}',
      '{"Plan":{"Node Type":"Seq Scan","Plans":[null]}}',
      '{"Plan":{"Node Type":"Sort","Plans":[{"Relation Name":"orders"}]}}',
      '{"Plan":{"Node Type":"Sort","Sort Key":"created_at DESC"}}',
      '{"Plan":{"Node Type":"   "}}',
    ];

    for (const input of malformedInputs) {
      const result = parseExplainPlanInput(input);
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.errorCode).toBe('MISSING_PLAN_OBJECT');
      expect(result.hintCommand).toBe(RECOMMENDED_EXPLAIN_COMMAND);
    }
  });
});
