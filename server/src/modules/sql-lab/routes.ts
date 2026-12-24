import { Router } from 'express';
import { z } from 'zod';
import {
  createBenchmarkLimiter,
  createIndexToggleLimiter,
} from '../../core/middleware/rateLimit.js';
import { getChallenges } from './challenges.js';
import {
  listCuratedIndexes,
  resetCuratedIndexes,
  toggleCuratedIndex,
} from './indexManager.js';
import {
  getSavedBenchmarkRun,
  listRecentBenchmarkRuns,
  runBenchmark,
  saveBenchmarkRun,
  type BenchmarkResponse,
} from './benchmarkService.js';

const plannerSettingsSchema = z
  .object({
    enable_seqscan: z.boolean().optional(),
    enable_indexscan: z.boolean().optional(),
    enable_bitmapscan: z.boolean().optional(),
    enable_hashjoin: z.boolean().optional(),
    enable_mergejoin: z.boolean().optional(),
    enable_nestloop: z.boolean().optional(),
  })
  .strict();

const benchmarkRequestSchema = z.object({
  mode: z.enum(['ab', 'single']).default('ab'),
  queryA: z.string().min(1, 'Query A is required.'),
  queryB: z.string().optional(),
  iterations: z.union([z.literal(1), z.literal(3), z.literal(5)]).default(3),
  plannerSettings: plannerSettingsSchema.optional(),
});

const toggleIndexSchema = z.object({
  indexId: z.string().min(1),
  enabled: z.boolean(),
});

const saveRunSchema = z.object({
  title: z.string().min(1).max(140),
  challengeId: z.string().nullable().optional(),
  result: z.object({
    mode: z.enum(['ab', 'single']),
    iterations: z.union([z.literal(1), z.literal(3), z.literal(5)]),
    plannerSettings: z.object({
      enable_seqscan: z.boolean(),
      enable_indexscan: z.boolean(),
      enable_bitmapscan: z.boolean(),
      enable_hashjoin: z.boolean(),
      enable_mergejoin: z.boolean(),
      enable_nestloop: z.boolean(),
    }),
    activeIndexes: z.array(z.string()),
    executedAt: z.string(),
    queryA: z
      .object({
        normalizedSql: z.string(),
        medianExecutionMs: z.number(),
      })
      .passthrough(),
    queryB: z
      .object({
        normalizedSql: z.string(),
        medianExecutionMs: z.number(),
      })
      .passthrough()
      .nullable(),
    comparison: z.record(z.unknown()).nullable(),
    equivalence: z.record(z.unknown()).nullable(),
  }),
});

export function createSqlLabRouter(): Router {
  const router = Router();
  const benchmarkLimiter = createBenchmarkLimiter();
  const indexLimiter = createIndexToggleLimiter();

  // List 6 built-in optimization challenges
  router.get('/challenges', async (_req, res, next) => {
    try {
      const challenges = await getChallenges();
      res.json({ challenges });
    } catch (err) {
      next(err);
    }
  });

  // List curated allowlisted indexes with live enabled status and sizes
  router.get('/indexes', async (_req, res, next) => {
    try {
      const indexes = await listCuratedIndexes();
      res.json({ indexes });
    } catch (err) {
      next(err);
    }
  });

  // Toggle a single allowlisted index (CREATE or DROP + ANALYZE)
  router.post('/indexes/toggle', indexLimiter, async (req, res, next) => {
    try {
      const parsed = toggleIndexSchema.parse(req.body);
      const outcome = await toggleCuratedIndex(parsed.indexId, parsed.enabled);
      res.json(outcome);
    } catch (err) {
      next(err);
    }
  });

  // Reset to clean PK-only baseline
  router.post('/indexes/reset', indexLimiter, async (_req, res, next) => {
    try {
      const indexes = await resetCuratedIndexes();
      res.json({ indexes });
    } catch (err) {
      next(err);
    }
  });

  // Execute live A/B or single-query benchmark inside read-only sandbox
  router.post('/benchmark', benchmarkLimiter, async (req, res, next) => {
    try {
      const parsed = benchmarkRequestSchema.parse(req.body);
      const result = await runBenchmark(parsed);
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  // List recent saved benchmark runs
  router.get('/runs', async (req, res, next) => {
    try {
      const limitParam = req.query.limit ? Number(req.query.limit) : 20;
      const runs = await listRecentBenchmarkRuns(
        Number.isFinite(limitParam) ? limitParam : 20
      );
      res.json({ runs });
    } catch (err) {
      next(err);
    }
  });

  // Save benchmark run and generate shareable permalink
  router.post('/runs', benchmarkLimiter, async (req, res, next) => {
    try {
      const parsed = saveRunSchema.parse(req.body);
      const saved = await saveBenchmarkRun({
        title: parsed.title,
        challengeId: parsed.challengeId ?? null,
        result: parsed.result as unknown as BenchmarkResponse,
      });
      res.status(201).json(saved);
    } catch (err) {
      next(err);
    }
  });

  // Load saved benchmark run by UUID
  router.get('/runs/:id', async (req, res, next) => {
    try {
      const run = await getSavedBenchmarkRun(req.params.id);
      res.json({ run });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
