import { Router } from 'express';
import { getPool } from '../../core/db/pool.js';
import { AppError } from '../../core/middleware/errorHandler.js';

const ALLOWED_WAREHOUSE_TABLES = new Set([
  'customers',
  'products',
  'orders',
  'order_items',
  'shipments',
]);

export interface WarehouseColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  defaultValue: string | null;
}

export interface WarehouseIndexInfo {
  name: string;
  definition: string;
  isPrimary: boolean;
  sizeBytes: number;
  sizePretty: string;
}

export interface WarehouseTableInfo {
  schema: string;
  name: string;
  rowCount: number;
  totalSizeBytes: number;
  totalSizePretty: string;
  tableSizePretty: string;
  indexSizePretty: string;
  columns: WarehouseColumnInfo[];
  indexes: WarehouseIndexInfo[];
}

export function createWarehouseRouter(): Router {
  const router = Router();

  router.get('/tables', async (_req, res, next) => {
    try {
      const pool = getPool();

      const tablesRes = await pool.query<{
        table_name: string;
        total_bytes: string;
        total_pretty: string;
        table_pretty: string;
        index_pretty: string;
        est_rows: string;
      }>(`
        SELECT
          c.relname AS table_name,
          pg_total_relation_size(c.oid)::text AS total_bytes,
          pg_size_pretty(pg_total_relation_size(c.oid)) AS total_pretty,
          pg_size_pretty(pg_table_size(c.oid)) AS table_pretty,
          pg_size_pretty(pg_indexes_size(c.oid)) AS index_pretty,
          GREATEST(c.reltuples::bigint, 0)::text AS est_rows
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'warehouse'
          AND c.relkind = 'r'
        ORDER BY c.relname ASC
      `);

      const columnsRes = await pool.query<{
        table_name: string;
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
        is_pk: boolean;
      }>(`
        SELECT
          cols.table_name,
          cols.column_name,
          cols.udt_name AS data_type,
          cols.is_nullable,
          cols.column_default,
          EXISTS (
            SELECT 1
            FROM information_schema.table_constraints tc
            JOIN information_schema.key_column_usage kcu
              ON tc.constraint_name = kcu.constraint_name
             AND tc.table_schema = kcu.table_schema
            WHERE tc.constraint_type = 'PRIMARY KEY'
              AND tc.table_schema = 'warehouse'
              AND tc.table_name = cols.table_name
              AND kcu.column_name = cols.column_name
          ) AS is_pk
        FROM information_schema.columns cols
        WHERE cols.table_schema = 'warehouse'
        ORDER BY cols.table_name, cols.ordinal_position
      `);

      const indexesRes = await pool.query<{
        table_name: string;
        index_name: string;
        indexdef: string;
        is_primary: boolean;
        size_bytes: string;
        size_pretty: string;
      }>(`
        SELECT
          t.relname AS table_name,
          i.relname AS index_name,
          pg_get_indexdef(i.oid) AS indexdef,
          ix.indisprimary AS is_primary,
          pg_relation_size(i.oid)::text AS size_bytes,
          pg_size_pretty(pg_relation_size(i.oid)) AS size_pretty
        FROM pg_index ix
        JOIN pg_class t ON t.oid = ix.indrelid
        JOIN pg_class i ON i.oid = ix.indexrelid
        JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'warehouse'
        ORDER BY t.relname, ix.indisprimary DESC, i.relname
      `);

      // Compute exact row counts across the 5 fixed warehouse tables
      const countsRes = await pool.query<{
        customers: number;
        products: number;
        orders: number;
        order_items: number;
        shipments: number;
      }>(`
        SELECT
          (SELECT COUNT(*)::int FROM warehouse.customers) AS customers,
          (SELECT COUNT(*)::int FROM warehouse.products) AS products,
          (SELECT COUNT(*)::int FROM warehouse.orders) AS orders,
          (SELECT COUNT(*)::int FROM warehouse.order_items) AS order_items,
          (SELECT COUNT(*)::int FROM warehouse.shipments) AS shipments
      `);

      const exactCountMap: Record<string, number> = countsRes.rows[0] ?? {};

      const columnsByTable = new Map<string, WarehouseColumnInfo[]>();
      for (const col of columnsRes.rows) {
        const list = columnsByTable.get(col.table_name) ?? [];
        list.push({
          name: col.column_name,
          dataType: col.data_type,
          nullable: col.is_nullable === 'YES',
          isPrimaryKey: col.is_pk,
          defaultValue: col.column_default,
        });
        columnsByTable.set(col.table_name, list);
      }

      const indexesByTable = new Map<string, WarehouseIndexInfo[]>();
      for (const idx of indexesRes.rows) {
        const list = indexesByTable.get(idx.table_name) ?? [];
        list.push({
          name: idx.index_name,
          definition: idx.indexdef,
          isPrimary: idx.is_primary,
          sizeBytes: Number(idx.size_bytes),
          sizePretty: idx.size_pretty,
        });
        indexesByTable.set(idx.table_name, list);
      }

      const tables: WarehouseTableInfo[] = tablesRes.rows.map((t) => ({
        schema: 'warehouse',
        name: t.table_name,
        rowCount: exactCountMap[t.table_name] ?? Number(t.est_rows),
        totalSizeBytes: Number(t.total_bytes),
        totalSizePretty: t.total_pretty,
        tableSizePretty: t.table_pretty,
        indexSizePretty: t.index_pretty,
        columns: columnsByTable.get(t.table_name) ?? [],
        indexes: indexesByTable.get(t.table_name) ?? [],
      }));

      res.json({ tables });
    } catch (err) {
      next(err);
    }
  });

  router.get('/tables/:tableName/preview', async (req, res, next) => {
    try {
      const { tableName } = req.params;
      if (!ALLOWED_WAREHOUSE_TABLES.has(tableName)) {
        throw new AppError(
          `Unknown warehouse table "${tableName}".`,
          404,
          'TABLE_NOT_FOUND'
        );
      }

      const pool = getPool();
      const client = await pool.connect();
      try {
        await client.query('BEGIN TRANSACTION READ ONLY');
        await client.query("SET LOCAL statement_timeout = '4000ms'");
        const result = await client.query(
          `SELECT * FROM warehouse.${tableName} ORDER BY id ASC LIMIT 20`
        );
        await client.query('COMMIT');

        res.json({
          table: tableName,
          columns: result.fields.map((f) => f.name),
          rows: result.rows,
        });
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch {
          // Ignore rollback failure
        }
        throw err;
      } finally {
        client.release();
      }
    } catch (err) {
      next(err);
    }
  });

  return router;
}
