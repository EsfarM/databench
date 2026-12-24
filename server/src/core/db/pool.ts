import { Pool, type PoolConfig } from 'pg';

const DEFAULT_DATABASE_URL =
  'postgresql://databench:databench@localhost:5432/databench';

export function buildPoolConfig(connectionString?: string): PoolConfig {
  const url = connectionString || process.env.DATABASE_URL || DEFAULT_DATABASE_URL;
  const pgSslEnv = process.env.PG_SSL?.toLowerCase();

  let useSsl = false;
  if (pgSslEnv === 'true' || pgSslEnv === '1') {
    useSsl = true;
  } else if (pgSslEnv === 'false' || pgSslEnv === '0') {
    useSsl = false;
  } else {
    const lower = url.toLowerCase();
    useSsl =
      lower.includes('sslmode=require') ||
      lower.includes('sslmode=verify') ||
      lower.includes('.neon.tech') ||
      lower.includes('.supabase.co');
  }

  return {
    connectionString: url,
    max: 12,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    ssl: useSsl ? { rejectUnauthorized: false } : undefined,
  };
}

let activePool: Pool | null = null;

export function getPool(): Pool {
  if (!activePool) {
    activePool = new Pool(buildPoolConfig());
    activePool.on('error', (err) => {
      console.error('[db] Unexpected idle client error:', err.message);
    });
  }
  return activePool;
}

export function setPool(pool: Pool): void {
  activePool = pool;
}

export async function closePool(): Promise<void> {
  if (activePool) {
    const closing = activePool;
    activePool = null;
    await closing.end();
  }
}

export interface DbStatus {
  connected: boolean;
  postgresVersion: string;
  databaseName: string;
  databaseSizeBytes: number;
  databaseSizePretty: string;
  totalWarehouseRows: number;
}

export async function getDatabaseStatus(pool: Pool = getPool()): Promise<DbStatus> {
  const client = await pool.connect();
  try {
    const metaRes = await client.query<{
      version: string;
      db_name: string;
      db_size_bytes: string;
      db_size_pretty: string;
    }>(`
      SELECT
        current_setting('server_version') AS version,
        current_database() AS db_name,
        pg_database_size(current_database())::text AS db_size_bytes,
        pg_size_pretty(pg_database_size(current_database())) AS db_size_pretty
    `);

    const rowsRes = await client.query<{ total_rows: string }>(`
      SELECT COALESCE(SUM(n_live_tup), 0)::bigint::text AS total_rows
      FROM pg_stat_user_tables
      WHERE schemaname = 'warehouse'
    `);

    let totalRows = Number(rowsRes.rows[0]?.total_rows ?? 0);

    if (totalRows === 0) {
      const exactRes = await client.query<{ total_rows: string }>(`
        SELECT (
          (SELECT COUNT(*) FROM warehouse.customers) +
          (SELECT COUNT(*) FROM warehouse.products) +
          (SELECT COUNT(*) FROM warehouse.orders) +
          (SELECT COUNT(*) FROM warehouse.order_items) +
          (SELECT COUNT(*) FROM warehouse.shipments)
        )::text AS total_rows
      `);
      totalRows = Number(exactRes.rows[0]?.total_rows ?? 0);
    }

    const row = metaRes.rows[0];
    return {
      connected: true,
      postgresVersion: row?.version ?? 'unknown',
      databaseName: row?.db_name ?? 'databench',
      databaseSizeBytes: Number(row?.db_size_bytes ?? 0),
      databaseSizePretty: row?.db_size_pretty ?? '0 bytes',
      totalWarehouseRows: totalRows,
    };
  } finally {
    client.release();
  }
}
