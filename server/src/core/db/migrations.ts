import type { Pool } from 'pg';
import { getPool } from './pool.js';

export async function runMigrations(pool: Pool = getPool()): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await client.query(`CREATE SCHEMA IF NOT EXISTS warehouse;`);
    await client.query(`CREATE SCHEMA IF NOT EXISTS workbench;`);

    // Shared synthetic warehouse schema (primary keys only; no secondary indexes by default)
    await client.query(`
      CREATE TABLE IF NOT EXISTS warehouse.customers (
        id INTEGER PRIMARY KEY,
        email TEXT NOT NULL,
        region TEXT NOT NULL,
        segment TEXT NOT NULL,
        signup_date DATE NOT NULL,
        lifetime_value NUMERIC(12, 2) NOT NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS warehouse.products (
        id INTEGER PRIMARY KEY,
        sku TEXT NOT NULL,
        category TEXT NOT NULL,
        brand TEXT NOT NULL,
        unit_cost NUMERIC(10, 2) NOT NULL,
        list_price NUMERIC(10, 2) NOT NULL,
        is_active BOOLEAN NOT NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS warehouse.orders (
        id INTEGER PRIMARY KEY,
        customer_id INTEGER NOT NULL REFERENCES warehouse.customers(id),
        status TEXT NOT NULL,
        channel TEXT NOT NULL,
        region TEXT NOT NULL,
        created_at TIMESTAMP NOT NULL,
        shipped_at TIMESTAMP NULL,
        total_amount NUMERIC(12, 2) NOT NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS warehouse.order_items (
        id INTEGER PRIMARY KEY,
        order_id INTEGER NOT NULL REFERENCES warehouse.orders(id),
        product_id INTEGER NOT NULL REFERENCES warehouse.products(id),
        quantity INTEGER NOT NULL,
        unit_price NUMERIC(10, 2) NOT NULL,
        discount_pct NUMERIC(5, 2) NOT NULL
      );
    `);

    await client.query(`
      CREATE TABLE IF NOT EXISTS warehouse.shipments (
        id INTEGER PRIMARY KEY,
        order_id INTEGER NOT NULL REFERENCES warehouse.orders(id),
        carrier TEXT NOT NULL,
        warehouse_code TEXT NOT NULL,
        status TEXT NOT NULL,
        transit_days INTEGER NULL,
        delivered_at TIMESTAMP NULL
      );
    `);

    // Workbench metadata schema
    await client.query(`
      CREATE TABLE IF NOT EXISTS workbench.benchmark_runs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        title TEXT NOT NULL,
        challenge_id TEXT NULL,
        mode TEXT NOT NULL DEFAULT 'ab',
        iterations INTEGER NOT NULL DEFAULT 3,
        query_a TEXT NOT NULL,
        query_b TEXT NULL,
        active_indexes JSONB NOT NULL DEFAULT '[]'::jsonb,
        planner_settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        result_summary JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await client.query(`
      CREATE INDEX IF NOT EXISTS idx_workbench_benchmark_runs_created
      ON workbench.benchmark_runs (created_at DESC);
    `);

    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
