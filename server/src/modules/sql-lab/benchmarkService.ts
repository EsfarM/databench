import crypto from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { getPool } from '../../core/db/pool.js';
import { AppError } from '../../core/middleware/errorHandler.js';
import { assertValidReadOnlySql } from './sqlValidator.js';
import {
  analyzeExplainJson,
  type AnalyzedPlan,
  type RawExplainEnvelope,
} from './planAnalyzer.js';
import { listCuratedIndexes } from './indexManager.js';

export interface PlannerSettings {
  enable_seqscan: boolean;
  enable_indexscan: boolean;
  enable_bitmapscan: boolean;
  enable_hashjoin: boolean;
  enable_mergejoin: boolean;
  enable_nestloop: boolean;
}

export const DEFAULT_PLANNER_SETTINGS: PlannerSettings = {
  enable_seqscan: true,
  enable_indexscan: true,
  enable_bitmapscan: true,
  enable_hashjoin: true,
  enable_mergejoin: true,
  enable_nestloop: true,
};

const ALLOWED_PLANNER_KEYS: readonly (keyof PlannerSettings)[] = [
  'enable_seqscan',
  'enable_indexscan',
  'enable_bitmapscan',
  'enable_hashjoin',
  'enable_mergejoin',
  'enable_nestloop',
];

const MAX_FINGERPRINT_ROWS = 5000;
const SAMPLE_PREVIEW_LIMIT = 20;

export interface IterationTiming {
  iteration: number;
  executionTimeMs: number;
  planningTimeMs: number;
  sharedHitBlocks: number;
  sharedReadBlocks: number;
}

export interface QueryBenchmarkMetrics {
  normalizedSql: string;
  iterations: IterationTiming[];
  medianExecutionMs: number;
  minExecutionMs: number;
  maxExecutionMs: number;
  medianPlanningMs: number;
  totalSharedHitBlocks: number;
  totalSharedReadBlocks: number;
  cacheHitRatio: number;
  actualRows: number;
  plan: AnalyzedPlan;
  columns: string[];
  sampleRows: Record<string, unknown>[];
  fingerprint: string;
  fingerprintTruncated: boolean;
}

export interface EquivalenceResult {
  matches: boolean;
  rowCountA: number;
  rowCountB: number;
  fingerprintA: string;
  fingerprintB: string;
  truncated: boolean;
  reason: string;
}

export interface BenchmarkComparison {
  speedupFactor: number;
  percentChange: number;
  timeDeltaMs: number;
  bufferDeltaBlocks: number;
  bufferReductionPct: number;
  winner: 'B' | 'A' | 'tie';
}

export interface BenchmarkResponse {
  mode: 'ab' | 'single';
  iterations: 1 | 3 | 5;
  plannerSettings: PlannerSettings;
  activeIndexes: string[];
  executedAt: string;
  queryA: QueryBenchmarkMetrics;
  queryB: QueryBenchmarkMetrics | null;
  comparison: BenchmarkComparison | null;
  equivalence: EquivalenceResult | null;
}

export interface BenchmarkRequest {
  mode: 'ab' | 'single';
  queryA: string;
  queryB?: string;
  iterations: 1 | 3 | 5;
  plannerSettings?: Partial<PlannerSettings>;
}

function round(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function canonicalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return null;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue);
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(obj).sort()) {
      sorted[key] = canonicalizeValue(obj[key]);
    }
    return sorted;
  }
  return value;
}

async function applyReadOnlySandbox(
  client: PoolClient,
  plannerSettings: PlannerSettings
): Promise<void> {
  await client.query('BEGIN TRANSACTION READ ONLY');
  await client.query("SET LOCAL statement_timeout = '4000ms'");
  await client.query("SET LOCAL lock_timeout = '1000ms'");

  for (const key of ALLOWED_PLANNER_KEYS) {
    const toggle = plannerSettings[key] ? 'on' : 'off';
    await client.query(`SET LOCAL ${key} = ${toggle}`);
  }
}

async function runExplainIteration(
  pool: Pool,
  normalizedSql: string,
  plannerSettings: PlannerSettings
): Promise<AnalyzedPlan> {
  const client = await pool.connect();
  try {
    await applyReadOnlySandbox(client, plannerSettings);

    const res = await client.query<{ 'QUERY PLAN': RawExplainEnvelope[] }>(
      `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${normalizedSql}`
    );

    await client.query('COMMIT');

    const rawPlan = res.rows[0]?.['QUERY PLAN'];
    if (!rawPlan) {
      throw new AppError('PostgreSQL returned an empty EXPLAIN payload.', 500, 'EXPLAIN_ERROR');
    }

    return analyzeExplainJson(rawPlan);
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
}

async function computeResultFingerprint(
  pool: Pool,
  normalizedSql: string,
  plannerSettings: PlannerSettings
): Promise<{
  fingerprint: string;
  fetchedCount: number;
  truncated: boolean;
  columns: string[];
  sampleRows: Record<string, unknown>[];
}> {
  const client = await pool.connect();
  try {
    await applyReadOnlySandbox(client, plannerSettings);

    const wrappedSql = `SELECT row_to_json(_db_src)::text AS row_json FROM (${normalizedSql}) AS _db_src LIMIT ${MAX_FINGERPRINT_ROWS + 1}`;
    const res = await client.query<{ row_json: string }>(wrappedSql);

    await client.query('COMMIT');

    const truncated = res.rows.length > MAX_FINGERPRINT_ROWS;
    const rowsToProcess = truncated
      ? res.rows.slice(0, MAX_FINGERPRINT_ROWS)
      : res.rows;

    const canonicalStrings: string[] = [];
    const sampleRows: Record<string, unknown>[] = [];
    let columns: string[] = [];

    for (let i = 0; i < rowsToProcess.length; i += 1) {
      const parsed = JSON.parse(rowsToProcess[i].row_json) as Record<string, unknown>;
      if (i === 0 && parsed && typeof parsed === 'object') {
        columns = Object.keys(parsed);
      }
      if (i < SAMPLE_PREVIEW_LIMIT) {
        sampleRows.push(parsed);
      }
      canonicalStrings.push(JSON.stringify(canonicalizeValue(parsed)));
    }

    // Sort lexicographically so identical multisets with different join orders match
    canonicalStrings.sort();

    const hash = crypto.createHash('sha256');
    for (const line of canonicalStrings) {
      hash.update(line);
      hash.update('\n');
    }

    return {
      fingerprint: hash.digest('hex').slice(0, 16),
      fetchedCount: rowsToProcess.length,
      truncated,
      columns,
      sampleRows,
    };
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
}

async function benchmarkSingleQuery(
  pool: Pool,
  rawSql: string,
  iterations: 1 | 3 | 5,
  plannerSettings: PlannerSettings
): Promise<QueryBenchmarkMetrics> {
  const normalizedSql = assertValidReadOnlySql(rawSql);

  const plans: AnalyzedPlan[] = [];
  const timings: IterationTiming[] = [];

  for (let i = 1; i <= iterations; i += 1) {
    const analyzed = await runExplainIteration(pool, normalizedSql, plannerSettings);
    plans.push(analyzed);
    timings.push({
      iteration: i,
      executionTimeMs: analyzed.executionTimeMs,
      planningTimeMs: analyzed.planningTimeMs,
      sharedHitBlocks: analyzed.totalSharedHitBlocks,
      sharedReadBlocks: analyzed.totalSharedReadBlocks,
    });
  }

  // Pick the median run by executionTimeMs
  const sortedIndices = plans
    .map((plan, idx) => ({ idx, time: plan.executionTimeMs }))
    .sort((a, b) => a.time - b.time);

  const medianEntry = sortedIndices[Math.floor(sortedIndices.length / 2)];
  const medianPlan = plans[medianEntry.idx];

  const execTimes = sortedIndices.map((item) => item.time);
  const planTimes = plans.map((p) => p.planningTimeMs).sort((a, b) => a - b);

  const fp = await computeResultFingerprint(pool, normalizedSql, plannerSettings);

  return {
    normalizedSql,
    iterations: timings,
    medianExecutionMs: round(medianPlan.executionTimeMs, 3),
    minExecutionMs: round(execTimes[0], 3),
    maxExecutionMs: round(execTimes[execTimes.length - 1], 3),
    medianPlanningMs: round(planTimes[Math.floor(planTimes.length / 2)], 3),
    totalSharedHitBlocks: medianPlan.totalSharedHitBlocks,
    totalSharedReadBlocks: medianPlan.totalSharedReadBlocks,
    cacheHitRatio: medianPlan.cacheHitRatio,
    actualRows: medianPlan.actualRows,
    plan: medianPlan,
    columns: fp.columns,
    sampleRows: fp.sampleRows,
    fingerprint: fp.fingerprint,
    fingerprintTruncated: fp.truncated,
  };
}

function buildComparison(
  a: QueryBenchmarkMetrics,
  b: QueryBenchmarkMetrics
): BenchmarkComparison {
  const timeA = Math.max(a.medianExecutionMs, 0.001);
  const timeB = Math.max(b.medianExecutionMs, 0.001);

  const speedupFactor = round(timeA / timeB, 2);
  const percentChange = round(((timeB - timeA) / timeA) * 100, 1);
  const timeDeltaMs = round(timeA - timeB, 3);

  const blocksA = a.totalSharedHitBlocks + a.totalSharedReadBlocks;
  const blocksB = b.totalSharedHitBlocks + b.totalSharedReadBlocks;
  const bufferDeltaBlocks = blocksA - blocksB;
  const bufferReductionPct =
    blocksA > 0 ? round(((blocksA - blocksB) / blocksA) * 100, 1) : 0;

  let winner: 'B' | 'A' | 'tie' = 'tie';
  if (Math.abs(percentChange) >= 3) {
    winner = timeB < timeA ? 'B' : 'A';
  }

  return {
    speedupFactor,
    percentChange,
    timeDeltaMs,
    bufferDeltaBlocks,
    bufferReductionPct,
    winner,
  };
}

function buildEquivalence(
  a: QueryBenchmarkMetrics,
  b: QueryBenchmarkMetrics
): EquivalenceResult {
  const rowCountMatch = a.actualRows === b.actualRows;
  const hashMatch = a.fingerprint === b.fingerprint;
  const matches = rowCountMatch && hashMatch;
  const truncated = a.fingerprintTruncated || b.fingerprintTruncated;

  let reason = 'Row counts and sorted output fingerprints match exactly.';
  if (!rowCountMatch) {
    reason = `Row count differs: Query A returned ${a.actualRows} rows while Query B returned ${b.actualRows} rows.`;
  } else if (!hashMatch) {
    reason =
      'Row counts match, but column names or row values differ between Query A and Query B.';
  } else if (truncated) {
    reason = `Row counts (${a.actualRows}) and first ${MAX_FINGERPRINT_ROWS} sorted rows match.`;
  }

  return {
    matches,
    rowCountA: a.actualRows,
    rowCountB: b.actualRows,
    fingerprintA: a.fingerprint,
    fingerprintB: b.fingerprint,
    truncated,
    reason,
  };
}

export async function runBenchmark(
  request: BenchmarkRequest,
  pool: Pool = getPool()
): Promise<BenchmarkResponse> {
  const plannerSettings: PlannerSettings = {
    ...DEFAULT_PLANNER_SETTINGS,
    ...(request.plannerSettings ?? {}),
  };

  if (request.mode === 'ab' && (!request.queryB || !request.queryB.trim())) {
    throw new AppError(
      'Query B is required when running in A/B comparison mode.',
      400,
      'MISSING_QUERY_B'
    );
  }

  const queryA = await benchmarkSingleQuery(
    pool,
    request.queryA,
    request.iterations,
    plannerSettings
  );

  let queryB: QueryBenchmarkMetrics | null = null;
  let comparison: BenchmarkComparison | null = null;
  let equivalence: EquivalenceResult | null = null;

  if (request.mode === 'ab' && request.queryB) {
    queryB = await benchmarkSingleQuery(
      pool,
      request.queryB,
      request.iterations,
      plannerSettings
    );
    comparison = buildComparison(queryA, queryB);
    equivalence = buildEquivalence(queryA, queryB);
  }

  const allIndexes = await listCuratedIndexes(pool);
  const activeIndexes = allIndexes.filter((idx) => idx.enabled).map((idx) => idx.id);

  return {
    mode: request.mode,
    iterations: request.iterations,
    plannerSettings,
    activeIndexes,
    executedAt: new Date().toISOString(),
    queryA,
    queryB,
    comparison,
    equivalence,
  };
}

export interface SavedBenchmarkSummary {
  id: string;
  title: string;
  challengeId: string | null;
  mode: 'ab' | 'single';
  iterations: number;
  activeIndexes: string[];
  medianAMs: number;
  medianBMs: number | null;
  speedupFactor: number | null;
  percentChange: number | null;
  equivalenceMatches: boolean | null;
  createdAt: string;
}

export interface SavedBenchmarkRecord {
  id: string;
  title: string;
  challengeId: string | null;
  mode: 'ab' | 'single';
  iterations: number;
  queryA: string;
  queryB: string | null;
  activeIndexes: string[];
  plannerSettings: PlannerSettings;
  result: BenchmarkResponse;
  createdAt: string;
}

export async function saveBenchmarkRun(
  payload: {
    title: string;
    challengeId?: string | null;
    result: BenchmarkResponse;
  },
  pool: Pool = getPool()
): Promise<{ id: string; createdAt: string; sharePath: string }> {
  const { title, challengeId = null, result } = payload;

  const res = await pool.query<{ id: string; created_at: Date }>(
    `
      INSERT INTO workbench.benchmark_runs (
        title,
        challenge_id,
        mode,
        iterations,
        query_a,
        query_b,
        active_indexes,
        planner_settings,
        result_summary
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8::jsonb, $9::jsonb)
      RETURNING id, created_at
    `,
    [
      title.trim().slice(0, 140),
      challengeId,
      result.mode,
      result.iterations,
      result.queryA.normalizedSql,
      result.queryB?.normalizedSql ?? null,
      JSON.stringify(result.activeIndexes),
      JSON.stringify(result.plannerSettings),
      JSON.stringify(result),
    ]
  );

  const row = res.rows[0];
  return {
    id: row.id,
    createdAt: row.created_at.toISOString(),
    sharePath: `/sql-lab/run/${row.id}`,
  };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function getSavedBenchmarkRun(
  id: string,
  pool: Pool = getPool()
): Promise<SavedBenchmarkRecord> {
  if (!UUID_REGEX.test(id)) {
    throw new AppError('Invalid benchmark run ID format.', 400, 'INVALID_RUN_ID');
  }

  const res = await pool.query<{
    id: string;
    title: string;
    challenge_id: string | null;
    mode: 'ab' | 'single';
    iterations: number;
    query_a: string;
    query_b: string | null;
    active_indexes: string[];
    planner_settings: PlannerSettings;
    result_summary: BenchmarkResponse;
    created_at: Date;
  }>(
    `
      SELECT
        id,
        title,
        challenge_id,
        mode,
        iterations,
        query_a,
        query_b,
        active_indexes,
        planner_settings,
        result_summary,
        created_at
      FROM workbench.benchmark_runs
      WHERE id = $1
    `,
    [id]
  );

  const row = res.rows[0];
  if (!row) {
    throw new AppError('Saved benchmark run not found.', 404, 'RUN_NOT_FOUND');
  }

  return {
    id: row.id,
    title: row.title,
    challengeId: row.challenge_id,
    mode: row.mode,
    iterations: row.iterations,
    queryA: row.query_a,
    queryB: row.query_b,
    activeIndexes: row.active_indexes ?? [],
    plannerSettings: row.planner_settings ?? DEFAULT_PLANNER_SETTINGS,
    result: row.result_summary,
    createdAt: row.created_at.toISOString(),
  };
}

export async function listRecentBenchmarkRuns(
  limit = 20,
  pool: Pool = getPool()
): Promise<SavedBenchmarkSummary[]> {
  const safeLimit = Math.min(Math.max(limit, 1), 50);

  const res = await pool.query<{
    id: string;
    title: string;
    challenge_id: string | null;
    mode: 'ab' | 'single';
    iterations: number;
    active_indexes: string[];
    result_summary: BenchmarkResponse;
    created_at: Date;
  }>(
    `
      SELECT
        id,
        title,
        challenge_id,
        mode,
        iterations,
        active_indexes,
        result_summary,
        created_at
      FROM workbench.benchmark_runs
      ORDER BY created_at DESC
      LIMIT $1
    `,
    [safeLimit]
  );

  return res.rows.map((row) => ({
    id: row.id,
    title: row.title,
    challengeId: row.challenge_id,
    mode: row.mode,
    iterations: row.iterations,
    activeIndexes: row.active_indexes ?? [],
    medianAMs: row.result_summary?.queryA?.medianExecutionMs ?? 0,
    medianBMs: row.result_summary?.queryB?.medianExecutionMs ?? null,
    speedupFactor: row.result_summary?.comparison?.speedupFactor ?? null,
    percentChange: row.result_summary?.comparison?.percentChange ?? null,
    equivalenceMatches: row.result_summary?.equivalence?.matches ?? null,
    createdAt: row.created_at.toISOString(),
  }));
}
