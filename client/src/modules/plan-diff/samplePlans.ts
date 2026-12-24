import type { RawExplainEnvelope } from './planAnalyzer';

export interface SamplePlanPair {
  id: string;
  name: string;
  shortLabel: string;
  summary: string;
  labelA: string;
  labelB: string;
  sqlA: string;
  sqlB: string;
  planAJson: string;
  planBJson: string;
}

const SAMPLE_1_PLAN_A: RawExplainEnvelope[] = [
  {
    Plan: {
      'Node Type': 'Sort',
      'Parallel Aware': false,
      'Startup Cost': 4820.15,
      'Total Cost': 4882.65,
      'Plan Rows': 25000,
      'Plan Width': 40,
      'Actual Startup Time': 176.41,
      'Actual Total Time': 184.18,
      'Actual Rows': 24800,
      'Actual Loops': 1,
      'Sort Key': ['created_at DESC'],
      'Sort Method': 'external merge',
      'Sort Space Used': 4608,
      'Sort Space Type': 'Disk',
      'Shared Hit Blocks': 1420,
      'Shared Read Blocks': 1840,
      'Temp Read Blocks': 576,
      'Temp Written Blocks': 578,
      Plans: [
        {
          'Node Type': 'Seq Scan',
          'Parallel Aware': false,
          'Relation Name': 'orders',
          Schema: 'public',
          Alias: 'orders',
          'Startup Cost': 0.0,
          'Total Cost': 3125.0,
          'Plan Rows': 25000,
          'Plan Width': 40,
          'Actual Startup Time': 0.08,
          'Actual Total Time': 112.64,
          'Actual Rows': 24800,
          'Actual Loops': 1,
          Filter: "((status)::text = 'shipped'::text)",
          'Rows Removed by Filter': 95200,
          'Shared Hit Blocks': 1420,
          'Shared Read Blocks': 1840,
        },
      ],
    },
    'Planning Time': 0.42,
    'Execution Time': 184.62,
  },
];

const SAMPLE_1_PLAN_B: RawExplainEnvelope[] = [
  {
    Plan: {
      'Node Type': 'Index Only Scan',
      'Parallel Aware': false,
      'Scan Direction': 'Forward',
      'Index Name': 'idx_orders_status_created_covering',
      'Relation Name': 'orders',
      Schema: 'public',
      Alias: 'orders',
      'Startup Cost': 0.43,
      'Total Cost': 1094.2,
      'Plan Rows': 25000,
      'Plan Width': 40,
      'Actual Startup Time': 0.03,
      'Actual Total Time': 4.08,
      'Actual Rows': 24800,
      'Actual Loops': 1,
      'Index Cond': "(status = 'shipped'::text)",
      'Heap Fetches': 0,
      'Shared Hit Blocks': 148,
      'Shared Read Blocks': 0,
    },
    'Planning Time': 0.31,
    'Execution Time': 4.2,
  },
];

const SAMPLE_2_PLAN_A: RawExplainEnvelope[] = [
  {
    Plan: {
      'Node Type': 'Aggregate',
      'Parallel Aware': false,
      'Startup Cost': 1495.2,
      'Total Cost': 1496.2,
      'Plan Rows': 40,
      'Plan Width': 48,
      'Actual Startup Time': 141.9,
      'Actual Total Time': 142.3,
      'Actual Rows': 42,
      'Actual Loops': 1,
      'Shared Hit Blocks': 28450,
      'Shared Read Blocks': 1920,
      Plans: [
        {
          'Node Type': 'Nested Loop',
          'Parallel Aware': false,
          'Join Type': 'Inner',
          'Startup Cost': 0.42,
          'Total Cost': 1490.5,
          'Plan Rows': 240,
          'Plan Width': 24,
          'Actual Startup Time': 0.14,
          'Actual Total Time': 134.8,
          'Actual Rows': 38400,
          'Actual Loops': 1,
          'Shared Hit Blocks': 28450,
          'Shared Read Blocks': 1920,
          Plans: [
            {
              'Node Type': 'Seq Scan',
              'Parallel Aware': false,
              'Relation Name': 'customers',
              Schema: 'public',
              Alias: 'c',
              'Startup Cost': 0.0,
              'Total Cost': 295.0,
              'Plan Rows': 40,
              'Plan Width': 16,
              'Actual Startup Time': 0.05,
              'Actual Total Time': 6.4,
              'Actual Rows': 6400,
              'Actual Loops': 1,
              Filter: "((segment = 'enterprise') AND (region = 'us-east'))",
              'Rows Removed by Filter': 3600,
              'Shared Hit Blocks': 210,
              'Shared Read Blocks': 12,
            },
            {
              'Node Type': 'Index Scan',
              'Parallel Aware': false,
              'Index Name': 'idx_orders_customer_id',
              'Relation Name': 'orders',
              Schema: 'public',
              Alias: 'o',
              'Startup Cost': 0.42,
              'Total Cost': 29.8,
              'Plan Rows': 6,
              'Plan Width': 16,
              'Actual Startup Time': 0.008,
              'Actual Total Time': 0.019,
              'Actual Rows': 6,
              'Actual Loops': 6400,
              'Index Cond': '(customer_id = c.id)',
              'Shared Hit Blocks': 28240,
              'Shared Read Blocks': 1908,
            },
          ],
        },
      ],
    },
    'Planning Time': 0.68,
    'Execution Time': 142.85,
  },
];

const SAMPLE_2_PLAN_B: RawExplainEnvelope[] = [
  {
    Plan: {
      'Node Type': 'Aggregate',
      'Parallel Aware': false,
      'Startup Cost': 2610.4,
      'Total Cost': 2611.2,
      'Plan Rows': 42,
      'Plan Width': 48,
      'Actual Startup Time': 18.85,
      'Actual Total Time': 19.12,
      'Actual Rows': 42,
      'Actual Loops': 1,
      'Shared Hit Blocks': 1680,
      'Shared Read Blocks': 110,
      Plans: [
        {
          'Node Type': 'Hash Join',
          'Parallel Aware': false,
          'Join Type': 'Inner',
          'Startup Cost': 375.0,
          'Total Cost': 2418.0,
          'Plan Rows': 38200,
          'Plan Width': 24,
          'Actual Startup Time': 2.85,
          'Actual Total Time': 15.6,
          'Actual Rows': 38400,
          'Actual Loops': 1,
          'Hash Cond': '(o.customer_id = c.id)',
          'Shared Hit Blocks': 1680,
          'Shared Read Blocks': 110,
          Plans: [
            {
              'Node Type': 'Seq Scan',
              'Parallel Aware': false,
              'Relation Name': 'orders',
              Schema: 'public',
              Alias: 'o',
              'Startup Cost': 0.0,
              'Total Cost': 1520.0,
              'Plan Rows': 60000,
              'Plan Width': 16,
              'Actual Startup Time': 0.02,
              'Actual Total Time': 7.9,
              'Actual Rows': 60000,
              'Actual Loops': 1,
              'Shared Hit Blocks': 1470,
              'Shared Read Blocks': 98,
            },
            {
              'Node Type': 'Hash',
              'Parallel Aware': false,
              'Startup Cost': 295.0,
              'Total Cost': 295.0,
              'Plan Rows': 6350,
              'Plan Width': 16,
              'Actual Startup Time': 2.75,
              'Actual Total Time': 2.76,
              'Actual Rows': 6400,
              'Actual Loops': 1,
              'Shared Hit Blocks': 210,
              'Shared Read Blocks': 12,
              Plans: [
                {
                  'Node Type': 'Seq Scan',
                  'Parallel Aware': false,
                  'Relation Name': 'customers',
                  Schema: 'public',
                  Alias: 'c',
                  'Startup Cost': 0.0,
                  'Total Cost': 295.0,
                  'Plan Rows': 6350,
                  'Plan Width': 16,
                  'Actual Startup Time': 0.03,
                  'Actual Total Time': 1.9,
                  'Actual Rows': 6400,
                  'Actual Loops': 1,
                  Filter: "((segment = 'enterprise') AND (region = 'us-east'))",
                  'Rows Removed by Filter': 3600,
                  'Shared Hit Blocks': 210,
                  'Shared Read Blocks': 12,
                },
              ],
            },
          ],
        },
      ],
    },
    'Planning Time': 0.54,
    'Execution Time': 19.4,
  },
];

export const SAMPLE_PLAN_PAIRS: readonly SamplePlanPair[] = [
  {
    id: 'seq-scan-disk-sort-to-index-only',
    name: 'Seq Scan + Disk Sort -> Index Only Scan',
    shortLabel: 'Seq Scan + Disk Sort -> Index Only Scan',
    summary:
      'Eliminates a 120,000-row sequential scan and 4.6 MB external disk sort with a covering composite index.',
    labelA: 'Before (main)',
    labelB: 'After (covering index)',
    sqlA: `SELECT id, customer_id, total_amount, created_at
FROM orders
WHERE status = 'shipped'
ORDER BY created_at DESC;`,
    sqlB: `-- With CREATE INDEX idx_orders_status_created_covering
--   ON orders (status, created_at DESC) INCLUDE (id, customer_id, total_amount);
SELECT id, customer_id, total_amount, created_at
FROM orders
WHERE status = 'shipped'
ORDER BY created_at DESC;`,
    planAJson: JSON.stringify(SAMPLE_1_PLAN_A, null, 2),
    planBJson: JSON.stringify(SAMPLE_1_PLAN_B, null, 2),
  },
  {
    id: 'row-estimate-nested-loop-to-hash-join',
    name: 'Row Estimate Misprediction (Nested Loop) -> Hash Join',
    shortLabel: 'Row Estimate Misprediction -> Hash Join',
    summary:
      'Fixes a 160x correlated-column planner underestimate that trapped the query in a 6,400-loop Nested Loop.',
    labelA: 'Before (stale stats)',
    labelB: 'After (extended stats + ANALYZE)',
    sqlA: `SELECT c.account_tier, COUNT(*) AS order_count, SUM(o.total_amount) AS revenue
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE c.segment = 'enterprise' AND c.region = 'us-east'
GROUP BY c.account_tier;`,
    sqlB: `-- After CREATE STATISTICS st_customers_seg_region ON segment, region FROM customers;
-- ANALYZE customers;
SELECT c.account_tier, COUNT(*) AS order_count, SUM(o.total_amount) AS revenue
FROM customers c
JOIN orders o ON o.customer_id = c.id
WHERE c.segment = 'enterprise' AND c.region = 'us-east'
GROUP BY c.account_tier;`,
    planAJson: JSON.stringify(SAMPLE_2_PLAN_A, null, 2),
    planBJson: JSON.stringify(SAMPLE_2_PLAN_B, null, 2),
  },
];
