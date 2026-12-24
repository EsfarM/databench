import type { Pool } from 'pg';
import { getPool } from './pool.js';

export interface SeedResult {
  seeded: boolean;
  durationMs: number;
  counts: {
    customers: number;
    products: number;
    orders: number;
    order_items: number;
    shipments: number;
  };
}

const WAREHOUSE_TABLES = [
  'warehouse.customers',
  'warehouse.products',
  'warehouse.orders',
  'warehouse.order_items',
  'warehouse.shipments',
] as const;

export async function seedWarehouse(pool: Pool = getPool()): Promise<SeedResult> {
  const start = performance.now();
  const client = await pool.connect();

  try {
    const existing = await client.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM warehouse.orders`
    );

    if ((existing.rows[0]?.cnt ?? 0) >= 60_000) {
      const counts = await getExactCounts(client);
      return {
        seeded: false,
        durationMs: Math.round(performance.now() - start),
        counts,
      };
    }

    await client.query('BEGIN');

    // Clear partial state if a previous seed was interrupted
    await client.query(`
      TRUNCATE TABLE
        warehouse.shipments,
        warehouse.order_items,
        warehouse.orders,
        warehouse.products,
        warehouse.customers
      RESTART IDENTITY CASCADE;
    `);

    // 1. Customers: 10,000 rows with skewed regions, segments, and mixed-case emails
    await client.query(`
      INSERT INTO warehouse.customers (id, email, region, segment, signup_date, lifetime_value)
      SELECT
        gs AS id,
        'Customer.' || LPAD(gs::text, 5, '0') || '@DataBench.io' AS email,
        CASE (ABS(hashtext('cust_reg:' || gs::text)) % 100)
          WHEN 0 THEN 'ap-east'
          WHEN 1 THEN 'ap-east'
          WHEN 2 THEN 'ap-east'
          WHEN 3 THEN 'ap-east'
          ELSE
            CASE
              WHEN (ABS(hashtext('cust_reg:' || gs::text)) % 100) < 42 THEN 'us-east'
              WHEN (ABS(hashtext('cust_reg:' || gs::text)) % 100) < 66 THEN 'us-west'
              WHEN (ABS(hashtext('cust_reg:' || gs::text)) % 100) < 84 THEN 'eu-west'
              WHEN (ABS(hashtext('cust_reg:' || gs::text)) % 100) < 94 THEN 'eu-central'
              ELSE 'ap-south'
            END
        END AS region,
        CASE
          WHEN (ABS(hashtext('cust_seg:' || gs::text)) % 100) < 55 THEN 'consumer'
          WHEN (ABS(hashtext('cust_seg:' || gs::text)) % 100) < 85 THEN 'smb'
          ELSE 'enterprise'
        END AS segment,
        DATE '2020-01-01' + (ABS(hashtext('cust_dt:' || gs::text)) % 1825) AS signup_date,
        ROUND((
          CASE
            WHEN (ABS(hashtext('cust_seg:' || gs::text)) % 100) < 55
              THEN 120 + (ABS(hashtext('cust_ltv:' || gs::text)) % 2400)
            WHEN (ABS(hashtext('cust_seg:' || gs::text)) % 100) < 85
              THEN 1800 + (ABS(hashtext('cust_ltv:' || gs::text)) % 14000)
            ELSE 9500 + (ABS(hashtext('cust_ltv:' || gs::text)) % 85000)
          END
          + ((ABS(hashtext('cust_cents:' || gs::text)) % 100) / 100.0)
        )::numeric, 2) AS lifetime_value
      FROM generate_series(1, 10000) AS gs;
    `);

    // 2. Products: 1,000 rows across 8 categories and 12 synthetic brands
    await client.query(`
      INSERT INTO warehouse.products (id, sku, category, brand, unit_cost, list_price, is_active)
      WITH base AS (
        SELECT
          gs AS id,
          (ARRAY[
            'Electronics',
            'Home & Office',
            'Apparel',
            'Industrial',
            'Fitness',
            'Accessories',
            'Hardware',
            'Audio'
          ])[1 + (ABS(hashtext('prod_cat:' || gs::text)) % 8)] AS category,
          (ARRAY[
            'Northstar',
            'Kestrel',
            'Vanguard',
            'Solstice',
            'Meridian',
            'Apex',
            'Cinder',
            'Horizon',
            'Cobalt',
            'Summit',
            'Lumen',
            'Polaris'
          ])[1 + (ABS(hashtext('prod_brand:' || gs::text)) % 12)] AS brand,
          ROUND((12 + (ABS(hashtext('prod_cost:' || gs::text)) % 420) + ((gs % 97) / 100.0))::numeric, 2) AS unit_cost,
          (ABS(hashtext('prod_margin:' || gs::text)) % 75) + 25 AS margin_pct,
          (ABS(hashtext('prod_act:' || gs::text)) % 100) < 85 AS is_active
        FROM generate_series(1, 1000) AS gs
      )
      SELECT
        id,
        'DB-SKU-' || LPAD(id::text, 4, '0') AS sku,
        category,
        brand,
        unit_cost,
        ROUND((unit_cost * (1 + margin_pct / 100.0))::numeric, 2) AS list_price,
        is_active
      FROM base;
    `);

    // 3. Orders: 60,000 rows with realistic skew (~8% in 2025, ~2.5% pending, ~14% unshipped NULLs)
    await client.query(`
      INSERT INTO warehouse.orders (id, customer_id, status, channel, region, created_at, shipped_at, total_amount)
      WITH raw_orders AS (
        SELECT
          gs AS id,
          CASE
            WHEN (ABS(hashtext('ord_skew:' || gs::text)) % 100) < 40
              THEN 1 + (ABS(hashtext('ord_cust_top:' || gs::text)) % 1500)
            ELSE 1 + (ABS(hashtext('ord_cust_all:' || gs::text)) % 10000)
          END AS customer_id,
          CASE
            WHEN (ABS(hashtext('ord_stat:' || gs::text)) % 1000) < 740 THEN 'delivered'
            WHEN (ABS(hashtext('ord_stat:' || gs::text)) % 1000) < 860 THEN 'shipped'
            WHEN (ABS(hashtext('ord_stat:' || gs::text)) % 1000) < 940 THEN 'cancelled'
            WHEN (ABS(hashtext('ord_stat:' || gs::text)) % 1000) < 975 THEN 'processing'
            ELSE 'pending'
          END AS status,
          CASE
            WHEN (ABS(hashtext('ord_chan:' || gs::text)) % 100) < 52 THEN 'web'
            WHEN (ABS(hashtext('ord_chan:' || gs::text)) % 100) < 83 THEN 'mobile'
            WHEN (ABS(hashtext('ord_chan:' || gs::text)) % 100) < 94 THEN 'api'
            ELSE 'partner'
          END AS channel,
          CASE
            WHEN (ABS(hashtext('ord_reg:' || gs::text)) % 100) < 38 THEN 'us-east'
            WHEN (ABS(hashtext('ord_reg:' || gs::text)) % 100) < 62 THEN 'us-west'
            WHEN (ABS(hashtext('ord_reg:' || gs::text)) % 100) < 80 THEN 'eu-west'
            WHEN (ABS(hashtext('ord_reg:' || gs::text)) % 100) < 90 THEN 'eu-central'
            WHEN (ABS(hashtext('ord_reg:' || gs::text)) % 100) < 96 THEN 'ap-south'
            ELSE 'ap-east'
          END AS region,
          CASE
            WHEN (ABS(hashtext('ord_yr:' || gs::text)) % 100) < 8
              THEN TIMESTAMP '2025-01-01 00:00:00'
                   + ((ABS(hashtext('ord_sec25:' || gs::text)) % 31535000) * INTERVAL '1 second')
            ELSE TIMESTAMP '2020-01-01 00:00:00'
                 + ((ABS(hashtext('ord_sec20:' || gs::text)) % 157766000) * INTERVAL '1 second')
          END AS created_at,
          ROUND((28 + (ABS(hashtext('ord_amt:' || gs::text)) % 2200) + ((gs % 99) / 100.0))::numeric, 2) AS total_amount,
          2 + (ABS(hashtext('ord_ship_hrs:' || gs::text)) % 94) AS ship_delay_hrs
        FROM generate_series(1, 60000) AS gs
      )
      SELECT
        id,
        customer_id,
        status,
        channel,
        region,
        created_at,
        CASE
          WHEN status IN ('delivered', 'shipped')
            THEN created_at + (ship_delay_hrs * INTERVAL '1 hour')
          ELSE NULL
        END AS shipped_at,
        total_amount
      FROM raw_orders;
    `);

    // 4. Order Items: 120,000 rows linked across orders and products
    await client.query(`
      INSERT INTO warehouse.order_items (id, order_id, product_id, quantity, unit_price, discount_pct)
      SELECT
        gs AS id,
        1 + (ABS(hashtext('oi_ord:' || gs::text)) % 60000) AS order_id,
        1 + (ABS(hashtext('oi_prod:' || gs::text)) % 1000) AS product_id,
        1 + (ABS(hashtext('oi_qty:' || gs::text)) % 8) AS quantity,
        ROUND((18 + (ABS(hashtext('oi_price:' || gs::text)) % 580) + ((gs % 89) / 100.0))::numeric, 2) AS unit_price,
        (ARRAY[0.00, 0.00, 0.00, 5.00, 10.00, 15.00, 20.00, 25.00])[
          1 + (ABS(hashtext('oi_disc:' || gs::text)) % 8)
        ]::numeric(5, 2) AS discount_pct
      FROM generate_series(1, 120000) AS gs;
    `);

    // 5. Shipments: 45,000 rows linked to shipped/delivered orders with realistic transit/delivery NULLs
    await client.query(`
      INSERT INTO warehouse.shipments (id, order_id, carrier, warehouse_code, status, transit_days, delivered_at)
      WITH eligible_orders AS (
        SELECT
          ROW_NUMBER() OVER (ORDER BY id) AS rn,
          id AS order_id,
          shipped_at
        FROM warehouse.orders
        WHERE shipped_at IS NOT NULL
        LIMIT 45000
      )
      SELECT
        rn::int AS id,
        order_id,
        (ARRAY['FastFreight', 'AeroShip', 'MetroParcel', 'CargoLine', 'DirectPost'])[
          1 + (ABS(hashtext('ship_car:' || rn::text)) % 5)
        ] AS carrier,
        (ARRAY['WH-EAST-1', 'WH-WEST-1', 'WH-EU-1', 'WH-EU-2', 'WH-AP-1'])[
          1 + (ABS(hashtext('ship_wh:' || rn::text)) % 5)
        ] AS warehouse_code,
        CASE
          WHEN (ABS(hashtext('ship_st:' || rn::text)) % 100) < 82 THEN 'delivered'
          WHEN (ABS(hashtext('ship_st:' || rn::text)) % 100) < 92 THEN 'in_transit'
          WHEN (ABS(hashtext('ship_st:' || rn::text)) % 100) < 97 THEN 'delayed'
          ELSE 'exception'
        END AS status,
        CASE
          WHEN (ABS(hashtext('ship_st:' || rn::text)) % 100) < 82
            THEN 1 + (ABS(hashtext('ship_days:' || rn::text)) % 9)
          ELSE NULL
        END AS transit_days,
        CASE
          WHEN (ABS(hashtext('ship_st:' || rn::text)) % 100) < 82
            THEN shipped_at + ((1 + (ABS(hashtext('ship_days:' || rn::text)) % 9)) * INTERVAL '1 day')
          ELSE NULL
        END AS delivered_at
      FROM eligible_orders;
    `);

    await client.query('COMMIT');

    // Run VACUUM ANALYZE outside a transaction to update both planner stats and the visibility map
    // (required for zero-heap-fetch Index-Only Scans).
    for (const table of WAREHOUSE_TABLES) {
      await client.query(`VACUUM ANALYZE ${table};`);
    }

    const counts = await getExactCounts(client);
    return {
      seeded: true,
      durationMs: Math.round(performance.now() - start),
      counts,
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // Ignore rollback failure if not inside a transaction
    }
    throw err;
  } finally {
    client.release();
  }
}

async function getExactCounts(
  client: import('pg').PoolClient
): Promise<SeedResult['counts']> {
  const res = await client.query<{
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

  return (
    res.rows[0] ?? {
      customers: 0,
      products: 0,
      orders: 0,
      order_items: 0,
      shipments: 0,
    }
  );
}
