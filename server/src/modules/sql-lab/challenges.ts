import type { Pool } from 'pg';
import { getPool } from '../../core/db/pool.js';

export interface SqlChallenge {
  id: string;
  title: string;
  category: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  targetSpeedup: string;
  scenario: string;
  hint: string;
  recommendedIndexes: string[];
  queryA: string;
  queryB: string;
}

interface PaginationCursor {
  createdAt: string;
  id: number;
}

let cachedCursor: PaginationCursor | null = null;

async function getPage500Cursor(pool: Pool): Promise<PaginationCursor> {
  if (cachedCursor) {
    return cachedCursor;
  }

  try {
    const res = await pool.query<{ created_at_str: string; id: number }>(`
      SELECT
        to_char(created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at_str,
        id
      FROM warehouse.orders
      ORDER BY created_at DESC, id DESC
      LIMIT 1 OFFSET 9999
    `);

    if (res.rows[0]) {
      cachedCursor = {
        createdAt: res.rows[0].created_at_str,
        id: res.rows[0].id,
      };
      return cachedCursor;
    }
  } catch {
    // Fallback if database is not yet seeded during unit tests
  }

  return {
    createdAt: '2024-06-15 12:00:00',
    id: 50000,
  };
}

export function resetChallengeCache(): void {
  cachedCursor = null;
}

export async function getChallenges(pool: Pool = getPool()): Promise<SqlChallenge[]> {
  const cursor = await getPage500Cursor(pool);

  return [
    {
      id: 'non-sargable-date',
      title: 'Non-Sargable Date Filter',
      category: 'Indexing & Sargability',
      difficulty: 'Beginner',
      targetSpeedup: '4x - 10x faster',
      scenario:
        'A 2025 revenue summary filters orders using EXTRACT(YEAR FROM created_at) = 2025. Wrapping an indexed column in a function prevents PostgreSQL from using a B-Tree index, forcing a full sequential scan over all 60,000 rows.',
      hint: 'Enable idx_orders_created_at and compare the wrapped function call in Query A against the half-open timestamp range predicate in Query B.',
      recommendedIndexes: ['idx_orders_created_at'],
      queryA: `SELECT
  region,
  status,
  COUNT(*) AS order_count,
  ROUND(SUM(total_amount), 2) AS gross_revenue
FROM warehouse.orders
WHERE EXTRACT(YEAR FROM created_at) = 2025
GROUP BY region, status
ORDER BY region, status;`,
      queryB: `SELECT
  region,
  status,
  COUNT(*) AS order_count,
  ROUND(SUM(total_amount), 2) AS gross_revenue
FROM warehouse.orders
WHERE created_at >= TIMESTAMP '2025-01-01 00:00:00'
  AND created_at < TIMESTAMP '2026-01-01 00:00:00'
GROUP BY region, status
ORDER BY region, status;`,
    },
    {
      id: 'correlated-subquery',
      title: 'Correlated Subquery vs. Window Function',
      category: 'Query Rewrite',
      difficulty: 'Intermediate',
      targetSpeedup: '10x - 40x faster',
      scenario:
        'An account health dashboard fetches the single most recent order for every enterprise customer in eu-central. Query A runs a correlated subquery per customer row, triggering repeated scans of warehouse.orders.',
      hint: 'Run baseline first to observe the correlated SubPlan cost, then compare against the single-pass ROW_NUMBER() window function in Query B (and try enabling idx_orders_customer_created).',
      recommendedIndexes: ['idx_orders_customer_created'],
      queryA: `SELECT
  c.id AS customer_id,
  c.email,
  o.id AS latest_order_id,
  o.created_at AS latest_order_at,
  o.total_amount
FROM warehouse.customers c
JOIN warehouse.orders o
  ON o.id = (
    SELECT o2.id
    FROM warehouse.orders o2
    WHERE o2.customer_id = c.id
    ORDER BY o2.created_at DESC, o2.id DESC
    LIMIT 1
  )
WHERE c.segment = 'enterprise'
  AND c.region = 'eu-central'
ORDER BY o.total_amount DESC, c.id ASC
LIMIT 50;`,
      queryB: `WITH ranked_orders AS (
  SELECT
    c.id AS customer_id,
    c.email,
    o.id AS latest_order_id,
    o.created_at AS latest_order_at,
    o.total_amount,
    ROW_NUMBER() OVER (
      PARTITION BY o.customer_id
      ORDER BY o.created_at DESC, o.id DESC
    ) AS rn
  FROM warehouse.customers c
  JOIN warehouse.orders o ON o.customer_id = c.id
  WHERE c.segment = 'enterprise'
    AND c.region = 'eu-central'
)
SELECT
  customer_id,
  email,
  latest_order_id,
  latest_order_at,
  total_amount
FROM ranked_orders
WHERE rn = 1
ORDER BY total_amount DESC, customer_id ASC
LIMIT 50;`,
    },
    {
      id: 'deep-offset-pagination',
      title: 'Deep OFFSET vs. Keyset Pagination',
      category: 'Pagination',
      difficulty: 'Intermediate',
      targetSpeedup: '15x - 100x faster',
      scenario:
        'An operations table paginates through 60,000 orders at 20 rows per page. Jumping to page 501 with OFFSET 10000 forces PostgreSQL to scan and discard 10,000 rows before returning 20.',
      hint: 'Enable idx_orders_created_at_id_desc. Keyset pagination seeks directly to the cursor tuple (created_at, id) in O(log N) time with zero discarded rows.',
      recommendedIndexes: ['idx_orders_created_at_id_desc'],
      queryA: `SELECT
  id,
  customer_id,
  status,
  region,
  created_at,
  total_amount
FROM warehouse.orders
ORDER BY created_at DESC, id DESC
LIMIT 20 OFFSET 10000;`,
      queryB: `SELECT
  id,
  customer_id,
  status,
  region,
  created_at,
  total_amount
FROM warehouse.orders
WHERE (created_at, id) < (TIMESTAMP '${cursor.createdAt}', ${cursor.id})
ORDER BY created_at DESC, id DESC
LIMIT 20;`,
    },
    {
      id: 'covering-index-only-scan',
      title: 'Covering Index-Only Scan',
      category: 'Covering Indexes',
      difficulty: 'Intermediate',
      targetSpeedup: '8x - 30x faster',
      scenario:
        'A billing reconciliation job finds the top 50 highest-revenue orders across 4,000 order IDs from the 120,000-row order_items table. Query A disables index range lookup with order_id + 0, forcing a full scan, while Query B achieves an Index-Only Scan.',
      hint: 'Enable idx_order_items_order_covering (with INCLUDE columns) and inspect Query B in the plan diff to confirm an Index Only Scan with 0 heap fetches.',
      recommendedIndexes: ['idx_order_items_order_covering'],
      queryA: `SELECT
  order_id,
  COUNT(*) AS item_count,
  ROUND(SUM(quantity * unit_price * (1 - discount_pct / 100.0)), 2) AS net_revenue
FROM warehouse.order_items
WHERE order_id + 0 BETWEEN 1000 AND 5000
GROUP BY order_id
ORDER BY net_revenue DESC, order_id ASC
LIMIT 50;`,
      queryB: `SELECT
  order_id,
  COUNT(*) AS item_count,
  ROUND(SUM(quantity * unit_price * (1 - discount_pct / 100.0)), 2) AS net_revenue
FROM warehouse.order_items
WHERE order_id BETWEEN 1000 AND 5000
GROUP BY order_id
ORDER BY net_revenue DESC, order_id ASC
LIMIT 50;`,
    },
    {
      id: 'partial-index-hot-queue',
      title: 'Partial Index for Hot Queue',
      category: 'Partial Indexes',
      difficulty: 'Beginner',
      targetSpeedup: '15x - 80x faster',
      scenario:
        'A fulfillment worker polls the 50 newest pending orders every few seconds. Pending orders represent only ~2.5% of the 60,000 historical orders, yet Query A scans the entire table and sorts.',
      hint: 'Enable idx_orders_pending_partial (WHERE status = \'pending\'). Compare its tiny disk footprint against a full index and observe the instant index scan in Query B.',
      recommendedIndexes: ['idx_orders_pending_partial'],
      queryA: `SELECT
  id,
  customer_id,
  region,
  channel,
  created_at,
  total_amount
FROM warehouse.orders
WHERE LOWER(status) = 'pending'
ORDER BY created_at DESC
LIMIT 50;`,
      queryB: `SELECT
  id,
  customer_id,
  region,
  channel,
  created_at,
  total_amount
FROM warehouse.orders
WHERE status = 'pending'
ORDER BY created_at DESC
LIMIT 50;`,
    },
    {
      id: 'join-aggregation-bottleneck',
      title: 'Join & Aggregation Bottleneck',
      category: 'Multi-Table Joins',
      difficulty: 'Advanced',
      targetSpeedup: '5x - 20x faster',
      scenario:
        'An executive category revenue report joins orders (60k), order_items (120k), and products (1k) for delivered 2025 orders in us-east. Non-sargable filters force full scans and large hash joins.',
      hint: 'Enable idx_orders_region_status_created and idx_order_items_order_covering. Query B pushes sargable predicates into a compact filtered CTE before joining line items.',
      recommendedIndexes: [
        'idx_orders_region_status_created',
        'idx_order_items_order_covering',
      ],
      queryA: `SELECT
  p.category,
  COUNT(DISTINCT o.id) AS order_count,
  SUM(oi.quantity) AS units_sold,
  ROUND(SUM(oi.quantity * oi.unit_price * (1 - oi.discount_pct / 100.0)), 2) AS net_revenue
FROM warehouse.orders o
JOIN warehouse.order_items oi ON oi.order_id = o.id
JOIN warehouse.products p ON p.id = oi.product_id
WHERE TO_CHAR(o.created_at, 'YYYY') = '2025'
  AND LOWER(o.region) = 'us-east'
  AND LOWER(o.status) = 'delivered'
GROUP BY p.category
ORDER BY net_revenue DESC;`,
      queryB: `WITH filtered_orders AS (
  SELECT id
  FROM warehouse.orders
  WHERE region = 'us-east'
    AND status = 'delivered'
    AND created_at >= TIMESTAMP '2025-01-01 00:00:00'
    AND created_at < TIMESTAMP '2026-01-01 00:00:00'
)
SELECT
  p.category,
  COUNT(DISTINCT fo.id) AS order_count,
  SUM(oi.quantity) AS units_sold,
  ROUND(SUM(oi.quantity * oi.unit_price * (1 - oi.discount_pct / 100.0)), 2) AS net_revenue
FROM filtered_orders fo
JOIN warehouse.order_items oi ON oi.order_id = fo.id
JOIN warehouse.products p ON p.id = oi.product_id
GROUP BY p.category
ORDER BY net_revenue DESC;`,
    },
  ];
}
