import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Pool } from 'pg';
import EmbeddedPostgres from 'embedded-postgres';
import { createApp } from '../src/app.js';
import { buildPoolConfig, closePool, setPool } from '../src/core/db/pool.js';
import { runMigrations } from '../src/core/db/migrations.js';
import { seedWarehouse } from '../src/core/db/seed.js';
import { resetChallengeCache } from '../src/modules/sql-lab/challenges.js';

let embeddedPg: EmbeddedPostgres | null = null;
let tempDataDir: string | null = null;
const app = createApp();

describe('DataBench API integration tests', () => {
  beforeAll(async () => {
    let connectionString = process.env.DATABASE_URL;

    if (!connectionString) {
      tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'databench-pg-test-'));
      const port = 55432 + Math.floor(Math.random() * 1000);
      embeddedPg = new EmbeddedPostgres({
        databaseDir: tempDataDir,
        user: 'databench',
        password: 'databench',
        port,
        persistent: false,
      });
      await embeddedPg.initialise();
      await embeddedPg.start();
      await embeddedPg.createDatabase('databench');
      connectionString = `postgresql://databench:databench@127.0.0.1:${port}/databench`;
    }

    const pool = new Pool(buildPoolConfig(connectionString));
    setPool(pool);

    await runMigrations(pool);
    await seedWarehouse(pool);
    resetChallengeCache();
  }, 90_000);

  afterAll(async () => {
    await closePool();
    if (embeddedPg) {
      await embeddedPg.stop();
    }
    if (tempDataDir && fs.existsSync(tempDataDir)) {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    }
  });

  it('GET /api/health reports connected Postgres and ~236,000 seeded rows', async () => {
    const res = await request(app).get('/api/health').expect(200);
    expect(res.body.status).toBe('ok');
    expect(res.body.database.connected).toBe(true);
    expect(res.body.database.totalWarehouseRows).toBeGreaterThanOrEqual(235_000);
    expect(res.body.database.postgresVersion).toBeTruthy();
  });

  it('GET /api/warehouse/tables returns all 5 warehouse tables and previews work', async () => {
    const res = await request(app).get('/api/warehouse/tables').expect(200);
    const names = res.body.tables.map((t: { name: string }) => t.name).sort();
    expect(names).toEqual([
      'customers',
      'order_items',
      'orders',
      'products',
      'shipments',
    ]);

    const ordersTable = res.body.tables.find(
      (t: { name: string }) => t.name === 'orders'
    );
    expect(ordersTable.rowCount).toBe(60000);
    expect(ordersTable.columns.length).toBeGreaterThanOrEqual(8);

    const preview = await request(app)
      .get('/api/warehouse/tables/orders/preview')
      .expect(200);
    expect(preview.body.rows).toHaveLength(20);
    expect(preview.body.columns).toContain('total_amount');

    await request(app).get('/api/warehouse/tables/nonexistent/preview').expect(404);
  });

  it('GET /api/sql-lab/challenges returns all 6 challenges', async () => {
    const res = await request(app).get('/api/sql-lab/challenges').expect(200);
    expect(res.body.challenges).toHaveLength(6);
    const ids = res.body.challenges.map((c: { id: string }) => c.id);
    expect(ids).toEqual([
      'non-sargable-date',
      'correlated-subquery',
      'deep-offset-pagination',
      'covering-index-only-scan',
      'partial-index-hot-queue',
      'join-aggregation-bottleneck',
    ]);
  });

  it('POST /api/sql-lab/benchmark verifies output equivalence and detects mismatches', async () => {
    // 1. Equivalent queries (Challenge 3: OFFSET vs Keyset pagination)
    const challengesRes = await request(app).get('/api/sql-lab/challenges').expect(200);
    const paginationChallenge = challengesRes.body.challenges.find(
      (c: { id: string }) => c.id === 'deep-offset-pagination'
    );

    const matchRes = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'ab',
        iterations: 1,
        queryA: paginationChallenge.queryA,
        queryB: paginationChallenge.queryB,
      })
      .expect(200);

    expect(matchRes.body.equivalence.matches).toBe(true);
    expect(matchRes.body.equivalence.rowCountA).toBe(20);
    expect(matchRes.body.equivalence.rowCountB).toBe(20);
    expect(matchRes.body.queryA.plan.root.nodeType).toBeTruthy();
    expect(matchRes.body.queryB.plan.root.nodeType).toBeTruthy();

    // 2. Output mismatch detection
    const mismatchRes = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'ab',
        iterations: 1,
        queryA: 'SELECT id, status FROM warehouse.orders ORDER BY id LIMIT 10',
        queryB: 'SELECT id, status FROM warehouse.orders ORDER BY id LIMIT 5',
      })
      .expect(200);

    expect(mismatchRes.body.equivalence.matches).toBe(false);
    expect(mismatchRes.body.equivalence.rowCountA).toBe(10);
    expect(mismatchRes.body.equivalence.rowCountB).toBe(5);
  });

  it('POST /api/sql-lab/benchmark rejects unsafe SQL and supports planner toggles', async () => {
    const rejected = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'single',
        iterations: 1,
        queryA: 'DELETE FROM warehouse.orders WHERE id = 1',
      })
      .expect(400);

    expect(rejected.body.code).toBe('SQL_VALIDATION_ERROR');

    const toggled = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'single',
        iterations: 1,
        queryA: 'SELECT id, total_amount FROM warehouse.orders WHERE id = 42',
        plannerSettings: { enable_indexscan: false, enable_bitmapscan: false },
      })
      .expect(200);

    expect(toggled.body.queryA.plan.root.nodeType).toBe('Seq Scan');
  });

  it('enforces index allowlist, creates/drops indexes, and persists saved runs', async () => {
    // Reject non-allowlisted index ID
    const badToggle = await request(app)
      .post('/api/sql-lab/indexes/toggle')
      .send({ indexId: 'idx_arbitrary_evil; DROP TABLE warehouse.orders', enabled: true })
      .expect(400);
    expect(badToggle.body.code).toBe('DISALLOWED_INDEX');

    // Enable curated partial index
    const enableRes = await request(app)
      .post('/api/sql-lab/indexes/toggle')
      .send({ indexId: 'idx_orders_pending_partial', enabled: true })
      .expect(200);

    expect(enableRes.body.index.enabled).toBe(true);
    expect(enableRes.body.index.sizeBytes).toBeGreaterThan(0);
    expect(typeof enableRes.body.buildTimeMs).toBe('number');

    // Run Challenge 5 (partial index hot queue) and save the run
    const challengesRes = await request(app).get('/api/sql-lab/challenges').expect(200);
    const partialChallenge = challengesRes.body.challenges.find(
      (c: { id: string }) => c.id === 'partial-index-hot-queue'
    );

    const benchRes = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'ab',
        iterations: 3,
        queryA: partialChallenge.queryA,
        queryB: partialChallenge.queryB,
      })
      .expect(200);

    expect(benchRes.body.equivalence.matches).toBe(true);
    expect(benchRes.body.activeIndexes).toContain('idx_orders_pending_partial');
    expect(benchRes.body.comparison.speedupFactor).toBeGreaterThan(1);

    // Save benchmark run and fetch via permalink
    const saveRes = await request(app)
      .post('/api/sql-lab/runs')
      .send({
        title: 'Partial Index Hot Queue Test',
        challengeId: 'partial-index-hot-queue',
        result: benchRes.body,
      })
      .expect(201);

    expect(saveRes.body.id).toBeTruthy();
    expect(saveRes.body.sharePath).toBe(`/sql-lab/run/${saveRes.body.id}`);

    const getRunRes = await request(app)
      .get(`/api/sql-lab/runs/${saveRes.body.id}`)
      .expect(200);
    expect(getRunRes.body.run.title).toBe('Partial Index Hot Queue Test');
    expect(getRunRes.body.run.result.equivalence.matches).toBe(true);

    const listRunsRes = await request(app).get('/api/sql-lab/runs').expect(200);
    expect(listRunsRes.body.runs.length).toBeGreaterThanOrEqual(1);

    // Reset all curated indexes back to PK-only baseline
    const resetRes = await request(app).post('/api/sql-lab/indexes/reset').expect(200);
    expect(
      resetRes.body.indexes.every((idx: { enabled: boolean }) => !idx.enabled)
    ).toBe(true);
  });

  it('all 6 built-in challenges produce exact output equivalence and Challenge 4 hits Index-Only Scan', async () => {
    const challengesRes = await request(app).get('/api/sql-lab/challenges').expect(200);
    const challenges = challengesRes.body.challenges as Array<{
      id: string;
      recommendedIndexes: string[];
      queryA: string;
      queryB: string;
    }>;

    // Enable covering index to verify Index-Only Scan with 0 heap fetches on Challenge 4
    await request(app)
      .post('/api/sql-lab/indexes/toggle')
      .send({ indexId: 'idx_order_items_order_covering', enabled: true })
      .expect(200);

    for (const challenge of challenges) {
      const res = await request(app)
        .post('/api/sql-lab/benchmark')
        .send({
          mode: 'ab',
          iterations: 1,
          queryA: challenge.queryA,
          queryB: challenge.queryB,
        })
        .expect(200);

      expect(res.body.equivalence.matches, `Challenge ${challenge.id} equivalence`).toBe(
        true
      );

      if (challenge.id === 'covering-index-only-scan') {
        const planJson = JSON.stringify(res.body.queryB.plan);
        expect(planJson).toContain('Index Only Scan');
        expect(
          res.body.queryB.plan.insights.some(
            (ins: { detail: string }) => ins.detail.includes('0 heap fetches')
          )
        ).toBe(true);
      }
    }

    await request(app).post('/api/sql-lab/indexes/reset').expect(200);
  });

  it('hardens equivalence hashing against trailing comments, duplicate columns, 64-bit BIGINT precision, oversized rows, and Unicode/XML sandbox bypasses', async () => {
    // 1. Trailing -- comment succeeds
    const trailingRes = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'single',
        iterations: 1,
        queryA: 'SELECT id FROM warehouse.orders LIMIT 5 -- trailing comment',
      })
      .expect(200);
    expect(trailingRes.body.queryA.actualRows).toBe(5);

    // 2. Duplicate column names must NOT produce false-positive Output Matches
    const dupColRes = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'ab',
        iterations: 1,
        queryA: 'SELECT 1 AS id, 2 AS id',
        queryB: 'SELECT 99 AS id, 2 AS id',
      })
      .expect(200);
    expect(dupColRes.body.equivalence.matches).toBe(false);

    // 3. 64-bit BIGINT values above Number.MAX_SAFE_INTEGER must NOT collapse to the same double
    const bigIntRes = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'ab',
        iterations: 1,
        queryA: 'SELECT 9007199254740993::bigint AS big_id',
        queryB: 'SELECT 9007199254740992::bigint AS big_id',
      })
      .expect(200);
    expect(bigIntRes.body.equivalence.matches).toBe(false);

    // 4. Oversized row payloads are rejected cleanly instead of OOMing Express
    const bigRowRes = await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'single',
        iterations: 1,
        queryA: "SELECT repeat('x', 20000) AS blob",
      })
      .expect(400);
    expect(bigRowRes.body.code).toBe('RESULT_TOO_LARGE');

    // 5. Unicode-escaped identifiers and query_to_xmlschema are rejected
    await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'single',
        iterations: 1,
        queryA: 'SELECT U&"set_\\0063onfig"(\'statement_timeout\', \'0\', false)',
      })
      .expect(400);

    await request(app)
      .post('/api/sql-lab/benchmark')
      .send({
        mode: 'single',
        iterations: 1,
        queryA: "SELECT query_to_xmlschema('SELECT 1', true, false, '')",
      })
      .expect(400);
  });
});
