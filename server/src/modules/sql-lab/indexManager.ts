import type { Pool } from 'pg';
import { getPool } from '../../core/db/pool.js';
import { AppError } from '../../core/middleware/errorHandler.js';

export type IndexKind = 'btree' | 'composite' | 'partial' | 'covering' | 'expression';

export interface CuratedIndexDefinition {
  id: string;
  name: string;
  table: string;
  kind: IndexKind;
  columns: string;
  description: string;
  ddl: string;
  dropSql: string;
  recommendedForChallenges: string[];
}

export interface CuratedIndexStatus {
  id: string;
  name: string;
  table: string;
  kind: IndexKind;
  columns: string;
  description: string;
  ddl: string;
  recommendedForChallenges: string[];
  enabled: boolean;
  sizeBytes: number;
  sizePretty: string;
  lastBuildTimeMs: number | null;
}

const INDEX_ADVISORY_LOCK_KEY = 8429103;

export const CURATED_INDEXES: readonly CuratedIndexDefinition[] = [
  {
    id: 'idx_orders_created_at',
    name: 'idx_orders_created_at',
    table: 'orders',
    kind: 'btree',
    columns: '(created_at)',
    description:
      'B-Tree index on orders.created_at for sargable date range scans and time-window aggregations.',
    ddl: 'CREATE INDEX IF NOT EXISTS idx_orders_created_at ON warehouse.orders (created_at)',
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_orders_created_at',
    recommendedForChallenges: ['non-sargable-date'],
  },
  {
    id: 'idx_orders_created_at_id_desc',
    name: 'idx_orders_created_at_id_desc',
    table: 'orders',
    kind: 'composite',
    columns: '(created_at DESC, id DESC)',
    description:
      'Composite descending index supporting keyset pagination without sorting or deep OFFSET scans.',
    ddl: 'CREATE INDEX IF NOT EXISTS idx_orders_created_at_id_desc ON warehouse.orders (created_at DESC, id DESC)',
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_orders_created_at_id_desc',
    recommendedForChallenges: ['deep-offset-pagination'],
  },
  {
    id: 'idx_orders_customer_created',
    name: 'idx_orders_customer_created',
    table: 'orders',
    kind: 'composite',
    columns: '(customer_id, created_at DESC, id DESC)',
    description:
      'Composite index for fast per-customer order history and latest-order lookups.',
    ddl: 'CREATE INDEX IF NOT EXISTS idx_orders_customer_created ON warehouse.orders (customer_id, created_at DESC, id DESC)',
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_orders_customer_created',
    recommendedForChallenges: ['correlated-subquery'],
  },
  {
    id: 'idx_orders_pending_partial',
    name: 'idx_orders_pending_partial',
    table: 'orders',
    kind: 'partial',
    columns: "(created_at DESC) WHERE status = 'pending'",
    description:
      'Compact partial index covering only the ~2.5% pending hot queue out of 60,000 orders.',
    ddl: "CREATE INDEX IF NOT EXISTS idx_orders_pending_partial ON warehouse.orders (created_at DESC) WHERE status = 'pending'",
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_orders_pending_partial',
    recommendedForChallenges: ['partial-index-hot-queue'],
  },
  {
    id: 'idx_order_items_order_covering',
    name: 'idx_order_items_order_covering',
    table: 'order_items',
    kind: 'covering',
    columns: '(order_id) INCLUDE (quantity, unit_price, discount_pct)',
    description:
      'Covering index enabling zero-heap-fetch Index-Only Scans for order revenue aggregation.',
    ddl: 'CREATE INDEX IF NOT EXISTS idx_order_items_order_covering ON warehouse.order_items (order_id) INCLUDE (quantity, unit_price, discount_pct)',
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_order_items_order_covering',
    recommendedForChallenges: ['covering-index-only-scan', 'join-aggregation-bottleneck'],
  },
  {
    id: 'idx_order_items_product_id',
    name: 'idx_order_items_product_id',
    table: 'order_items',
    kind: 'btree',
    columns: '(product_id)',
    description:
      'B-Tree index on order_items.product_id for product lookups and category rollups.',
    ddl: 'CREATE INDEX IF NOT EXISTS idx_order_items_product_id ON warehouse.order_items (product_id)',
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_order_items_product_id',
    recommendedForChallenges: [],
  },
  {
    id: 'idx_orders_region_status_created',
    name: 'idx_orders_region_status_created',
    table: 'orders',
    kind: 'composite',
    columns: '(region, status, created_at)',
    description:
      'Multi-column composite index for regional and status-filtered reporting queries.',
    ddl: 'CREATE INDEX IF NOT EXISTS idx_orders_region_status_created ON warehouse.orders (region, status, created_at)',
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_orders_region_status_created',
    recommendedForChallenges: ['join-aggregation-bottleneck'],
  },
  {
    id: 'idx_customers_lower_email',
    name: 'idx_customers_lower_email',
    table: 'customers',
    kind: 'expression',
    columns: '(LOWER(email))',
    description:
      'Expression index supporting case-insensitive customer email lookups without a sequential scan.',
    ddl: 'CREATE INDEX IF NOT EXISTS idx_customers_lower_email ON warehouse.customers (LOWER(email))',
    dropSql: 'DROP INDEX IF EXISTS warehouse.idx_customers_lower_email',
    recommendedForChallenges: [],
  },
];

const ALLOWLIST_MAP = new Map<string, CuratedIndexDefinition>(
  CURATED_INDEXES.map((def) => [def.id, def])
);

// Tracks build times in memory for the current server process
const lastBuildTimeMap = new Map<string, number>();

// In-process serialization queue for DDL mutations
let mutationQueue: Promise<void> = Promise.resolve();

async function withSerializedIndexLock<T>(
  pool: Pool,
  fn: (client: import('pg').PoolClient) => Promise<T>
): Promise<T> {
  const prev = mutationQueue;
  let releaseQueue!: () => void;
  mutationQueue = new Promise<void>((resolve) => {
    releaseQueue = resolve;
  });

  await prev;

  const client = await pool.connect();
  let destroyClient = false;
  try {
    await client.query('BEGIN');
    await client.query("SET LOCAL lock_timeout = '5000ms'");
    await client.query('SELECT pg_advisory_xact_lock($1)', [
      INDEX_ADVISORY_LOCK_KEY,
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      destroyClient = true;
    }
    throw err;
  } finally {
    client.release(destroyClient);
    releaseQueue();
  }
}

export function getCuratedIndexDefinition(
  indexId: string
): CuratedIndexDefinition | undefined {
  return ALLOWLIST_MAP.get(indexId);
}

export async function listCuratedIndexes(
  pool: Pool = getPool()
): Promise<CuratedIndexStatus[]> {
  const res = await pool.query<{
    indexname: string;
    size_bytes: string;
    size_pretty: string;
  }>(`
    SELECT
      c.relname AS indexname,
      pg_relation_size(c.oid)::text AS size_bytes,
      pg_size_pretty(pg_relation_size(c.oid)) AS size_pretty
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'warehouse'
      AND c.relkind = 'i'
  `);

  const liveMap = new Map(
    res.rows.map((r) => [
      r.indexname,
      { sizeBytes: Number(r.size_bytes), sizePretty: r.size_pretty },
    ])
  );

  return CURATED_INDEXES.map((def) => {
    const live = liveMap.get(def.name);
    return {
      id: def.id,
      name: def.name,
      table: def.table,
      kind: def.kind,
      columns: def.columns,
      description: def.description,
      ddl: def.ddl,
      recommendedForChallenges: def.recommendedForChallenges,
      enabled: Boolean(live),
      sizeBytes: live?.sizeBytes ?? 0,
      sizePretty: live?.sizePretty ?? '0 bytes',
      lastBuildTimeMs: live ? (lastBuildTimeMap.get(def.id) ?? null) : null,
    };
  });
}

export async function toggleCuratedIndex(
  indexId: string,
  enabled: boolean,
  pool: Pool = getPool()
): Promise<{
  index: CuratedIndexStatus;
  buildTimeMs: number | null;
  indexes: CuratedIndexStatus[];
}> {
  const def = ALLOWLIST_MAP.get(indexId);
  if (!def) {
    throw new AppError(
      `Index "${indexId}" is not in the curated allowlist. Raw DDL is not permitted.`,
      400,
      'DISALLOWED_INDEX'
    );
  }

  let buildTimeMs: number | null = null;

  await withSerializedIndexLock(pool, async (client) => {
    const start = performance.now();
    if (enabled) {
      await client.query(def.ddl);
      buildTimeMs = Math.round(performance.now() - start);
      lastBuildTimeMap.set(def.id, buildTimeMs);
    } else {
      await client.query(def.dropSql);
      lastBuildTimeMap.delete(def.id);
    }

    // Refresh planner statistics on the affected warehouse table
    await client.query(`ANALYZE warehouse.${def.table}`);
  });

  const indexes = await listCuratedIndexes(pool);
  const updated = indexes.find((idx) => idx.id === def.id);
  if (!updated) {
    throw new AppError('Failed to resolve updated index metadata.', 500, 'INDEX_ERROR');
  }

  return {
    index: updated,
    buildTimeMs,
    indexes,
  };
}

export async function resetCuratedIndexes(
  pool: Pool = getPool()
): Promise<CuratedIndexStatus[]> {
  await withSerializedIndexLock(pool, async (client) => {
    const touchedTables = new Set<string>();
    for (const def of CURATED_INDEXES) {
      await client.query(def.dropSql);
      lastBuildTimeMap.delete(def.id);
      touchedTables.add(def.table);
    }
    for (const table of touchedTables) {
      await client.query(`ANALYZE warehouse.${table}`);
    }
  });

  return listCuratedIndexes(pool);
}
