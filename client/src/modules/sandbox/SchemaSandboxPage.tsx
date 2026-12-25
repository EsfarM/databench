import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Cpu,
  Database,
  FlaskConical,
  Layers,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Table2,
} from 'lucide-react';
import {
  DEFAULT_PLANNER_SETTINGS,
  type BenchmarkResponse,
  type PlannerSettings,
} from '../../types/databench';
import {
  buildSynthesizePlan,
  computeDefaultRowCounts,
} from './dataSynthesizer';
import { sanitizeDdl } from './ddlSanitizer';
import { IndexConsolePanel } from './IndexConsolePanel';
import { PGliteSandboxClient, SandboxWorkerResetError } from './pgliteClient';
import { SandboxBenchmarkPanel } from './SandboxBenchmarkPanel';
import { SCHEMA_PRESETS, type SchemaPreset } from './schemaPresets';
import { SchemaStepPanel } from './SchemaStepPanel';
import { SynthesizerPanel } from './SynthesizerPanel';
import type {
  DistributionMode,
  NullRatio,
  SandboxEngineStatus,
  SandboxSchemaSnapshot,
  SynthesizeResult,
} from './types';

export function SchemaSandboxPage() {
  const initialPreset = SCHEMA_PRESETS[0];

  const clientRef = useRef<PGliteSandboxClient | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const [engineStatus, setEngineStatus] =
    useState<SandboxEngineStatus>('loading');
  const [postgresVersion, setPostgresVersion] = useState<string>(
    'PostgreSQL (PGlite WASM)'
  );
  const [engineError, setEngineError] = useState<string | null>(null);

  // Step 1: DDL & Schema
  const [activePresetId, setActivePresetId] = useState<string | null>(
    initialPreset.id
  );
  const [ddl, setDdl] = useState<string>(initialPreset.ddl);
  const [sanitizerEnabled, setSanitizerEnabled] = useState<boolean>(true);
  const [schema, setSchema] = useState<SandboxSchemaSnapshot | null>(null);
  const [applyingSchema, setApplyingSchema] = useState<boolean>(false);
  const [lastApplyMs, setLastApplyMs] = useState<number | null>(null);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  // Step 2: Synthetic Data Generator
  const [rowCounts, setRowCounts] = useState<Record<string, number>>(
    initialPreset.defaultRowCounts
  );
  const [distribution, setDistribution] = useState<DistributionMode>('skewed');
  const [nullRatio, setNullRatio] = useState<NullRatio>(0.1);
  const [synthesizing, setSynthesizing] = useState<boolean>(false);
  const [synthResult, setSynthResult] = useState<SynthesizeResult | null>(null);
  const [synthError, setSynthError] = useState<string | null>(null);

  // Step 3A: Custom Index Console
  const [indexDdl, setIndexDdl] = useState<string>(
    initialPreset.recommendedIndexDdl
  );
  const [indexBusy, setIndexBusy] = useState<boolean>(false);
  const [indexMessage, setIndexMessage] = useState<string | null>(null);
  const [indexError, setIndexError] = useState<string | null>(null);

  // Step 3B: A/B Query Benchmarker
  const [mode, setMode] = useState<'ab' | 'single'>('ab');
  const [iterations, setIterations] = useState<1 | 3>(3);
  const [queryA, setQueryA] = useState<string>(initialPreset.queryA);
  const [queryB, setQueryB] = useState<string>(initialPreset.queryB);
  const [queryALabel, setQueryALabel] = useState<string>(
    initialPreset.queryALabel
  );
  const [queryBLabel, setQueryBLabel] = useState<string>(
    initialPreset.queryBLabel
  );
  const [scenarioNote, setScenarioNote] = useState<string | null>(
    initialPreset.scenarioNote
  );
  const [plannerSettings, setPlannerSettings] = useState<PlannerSettings>({
    ...DEFAULT_PLANNER_SETTINGS,
  });
  const [benchmarkRunning, setBenchmarkRunning] = useState<boolean>(false);
  const [benchmarkResult, setBenchmarkResult] =
    useState<BenchmarkResponse | null>(null);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);

  // Boot the dedicated PGlite Web Worker lazily when /sandbox mounts
  useEffect(() => {
    isMountedRef.current = true;
    const client = new PGliteSandboxClient();
    clientRef.current = client;

    setEngineStatus('loading');
    setEngineError(null);

    void client
      .init()
      .then((res) => {
        if (!isMountedRef.current) return;
        setPostgresVersion(res.postgresVersion);
        setEngineStatus('ready');
      })
      .catch((err: unknown) => {
        if (!isMountedRef.current) return;
        setEngineStatus('error');
        setEngineError(
          err instanceof Error
            ? err.message
            : 'Failed to initialize local PGlite WASM engine.'
        );
      });

    return () => {
      isMountedRef.current = false;
      client.dispose();
      clientRef.current = null;
    };
  }, []);

  // Shared recovery helper when a timeout or fatal WASM error restarts the worker
  const handleWorkerRestart = useCallback(() => {
    const client = clientRef.current;
    setSchema(null);
    setLastApplyMs(null);
    setSynthResult(null);
    setIndexMessage(null);
    setBenchmarkResult(null);

    if (!client) return;
    setEngineStatus('restarting');
    setEngineError(null);

    void client
      .init()
      .then((info) => {
        if (!isMountedRef.current) return;
        setPostgresVersion(info.postgresVersion);
        setEngineStatus('ready');
      })
      .catch((initErr: unknown) => {
        if (!isMountedRef.current) return;
        setEngineStatus('error');
        setEngineError(
          initErr instanceof Error
            ? initErr.message
            : 'Failed to reinitialize local PGlite WASM engine after restart.'
        );
      });
  }, []);

  const handleLoadPreset = useCallback((preset: SchemaPreset) => {
    setActivePresetId(preset.id);
    setDdl(preset.ddl);
    setRowCounts({ ...preset.defaultRowCounts });
    setIndexDdl(preset.recommendedIndexDdl);
    setQueryA(preset.queryA);
    setQueryB(preset.queryB);
    setQueryALabel(preset.queryALabel);
    setQueryBLabel(preset.queryBLabel);
    setScenarioNote(preset.scenarioNote);
    setSchemaError(null);
    setSynthError(null);
    setIndexError(null);
    setIndexMessage(null);
    setBenchmarkError(null);
    setBenchmarkResult(null);
  }, []);

  const handleChangeDdl = useCallback((value: string) => {
    setDdl(value);
    setActivePresetId(null);
  }, []);

  const handleApplySchema = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;

    setApplyingSchema(true);
    setSchemaError(null);
    setSynthError(null);
    setSynthResult(null);
    setIndexError(null);
    setIndexMessage(null);
    setBenchmarkResult(null);
    setBenchmarkError(null);

    try {
      const sanitized = sanitizeDdl(ddl, sanitizerEnabled);
      if (!sanitized.sanitizedSql.trim()) {
        throw new Error(
          sanitized.warnings[0] ?? 'Paste valid CREATE TABLE DDL before applying.'
        );
      }

      const res = await client.applySchema(sanitized.sanitizedSql);
      setSchema(res.schema);
      setLastApplyMs(res.durationMs);

      // Compute smart default row counts (preserve preset defaults when table names match)
      const smartDefaults = computeDefaultRowCounts(res.schema.tables);
      const activePreset = activePresetId
        ? SCHEMA_PRESETS.find((p) => p.id === activePresetId)
        : null;

      const mergedCounts: Record<string, number> = {};
      for (const tbl of res.schema.tables) {
        mergedCounts[tbl.qualifiedName] =
          activePreset?.defaultRowCounts[tbl.qualifiedName] ??
          smartDefaults[tbl.qualifiedName] ??
          10_000;
      }
      setRowCounts(mergedCounts);
    } catch (err: unknown) {
      if (err instanceof SandboxWorkerResetError && err.restarted) {
        handleWorkerRestart();
      } else {
        // applySchema wipes existing schemas before executing DDL, so clear stale UI state
        setSchema(null);
        setLastApplyMs(null);
        setSynthResult(null);
        setIndexMessage(null);
        setBenchmarkResult(null);
      }
      setSchemaError(
        err instanceof Error ? err.message : 'Failed to apply DDL schema.'
      );
    } finally {
      setApplyingSchema(false);
    }
  }, [ddl, sanitizerEnabled, activePresetId, handleWorkerRestart]);

  const handleChangeRowCount = useCallback(
    (qualifiedName: string, count: number) => {
      setRowCounts((prev) => ({ ...prev, [qualifiedName]: count }));
    },
    []
  );

  const handleSynthesize = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !schema || schema.tables.length === 0) return;

    setSynthesizing(true);
    setSynthError(null);
    setBenchmarkResult(null);
    setBenchmarkError(null);

    try {
      const plan = buildSynthesizePlan(schema.tables, {
        rowCounts,
        distribution,
        nullRatio,
      });
      const res = await client.synthesize(plan);
      setSynthResult(res);
      setSchema(res.schema);
    } catch (err: unknown) {
      if (err instanceof SandboxWorkerResetError && err.restarted) {
        handleWorkerRestart();
      }
      setSynthError(
        err instanceof Error
          ? err.message
          : 'Failed to synthesize synthetic rows.'
      );
    } finally {
      setSynthesizing(false);
    }
  }, [schema, rowCounts, distribution, nullRatio, handleWorkerRestart]);

  const handleRunIndexDdl = useCallback(async () => {
    const client = clientRef.current;
    if (!client || !indexDdl.trim()) return;

    setIndexBusy(true);
    setIndexError(null);
    setIndexMessage(null);

    try {
      const res = await client.execIndexDdl(indexDdl);
      setSchema(res.schema);
      setIndexMessage(
        `Executed index DDL and VACUUM ANALYZE in ${res.durationMs.toFixed(1)} ms`
      );
    } catch (err: unknown) {
      if (err instanceof SandboxWorkerResetError && err.restarted) {
        handleWorkerRestart();
      }
      setIndexError(
        err instanceof Error ? err.message : 'Failed to execute index DDL.'
      );
    } finally {
      setIndexBusy(false);
    }
  }, [indexDdl, handleWorkerRestart]);

  const handleDropIndex = useCallback(
    async (schemaName: string, indexName: string) => {
      const client = clientRef.current;
      if (!client) return;

      setIndexBusy(true);
      setIndexError(null);
      setIndexMessage(null);

      try {
        const res = await client.dropIndex(schemaName, indexName);
        setSchema(res.schema);
        setIndexMessage(`Dropped index ${indexName} and refreshed stats`);
      } catch (err: unknown) {
        if (err instanceof SandboxWorkerResetError && err.restarted) {
          handleWorkerRestart();
        }
        setIndexError(
          err instanceof Error ? err.message : `Failed to drop ${indexName}.`
        );
      } finally {
        setIndexBusy(false);
      }
    },
    [handleWorkerRestart]
  );

  const handleRunAnalyze = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;

    setIndexBusy(true);
    setIndexError(null);
    setIndexMessage(null);

    try {
      const res = await client.runAnalyze();
      setSchema(res.schema);
      setIndexMessage(`VACUUM ANALYZE completed in ${res.durationMs.toFixed(1)} ms`);
    } catch (err: unknown) {
      if (err instanceof SandboxWorkerResetError && err.restarted) {
        handleWorkerRestart();
      }
      setIndexError(
        err instanceof Error ? err.message : 'Failed to run ANALYZE.'
      );
    } finally {
      setIndexBusy(false);
    }
  }, [handleWorkerRestart]);

  const handleSwapQueries = useCallback(() => {
    setQueryA(queryB);
    setQueryB(queryA);
    setQueryALabel(queryBLabel);
    setQueryBLabel(queryALabel);
  }, [queryA, queryB, queryALabel, queryBLabel]);

  const handleRunBenchmark = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;

    setBenchmarkRunning(true);
    setBenchmarkError(null);

    try {
      const res = await client.benchmark({
        mode,
        queryA,
        queryB: mode === 'ab' ? queryB : undefined,
        iterations,
        plannerSettings,
      });
      setBenchmarkResult(res);
    } catch (err: unknown) {
      if (err instanceof SandboxWorkerResetError && err.restarted) {
        handleWorkerRestart();
      }
      setBenchmarkError(
        err instanceof Error ? err.message : 'Benchmark execution failed.'
      );
    } finally {
      setBenchmarkRunning(false);
    }
  }, [mode, queryA, queryB, iterations, plannerSettings, handleWorkerRestart]);

  const handleResetSandbox = useCallback(async () => {
    const client = clientRef.current;
    if (!client) return;

    setEngineStatus('restarting');
    setEngineError(null);
    setSchema(null);
    setLastApplyMs(null);
    setSchemaError(null);
    setSynthResult(null);
    setSynthError(null);
    setIndexMessage(null);
    setIndexError(null);
    setBenchmarkResult(null);
    setBenchmarkError(null);

    try {
      const res = await client.reset();
      setPostgresVersion(res.postgresVersion);
      setEngineStatus('ready');
    } catch (err: unknown) {
      setEngineStatus('error');
      setEngineError(
        err instanceof Error
          ? err.message
          : 'Failed to restart PGlite WASM worker.'
      );
    }
  }, []);

  const anyBusy =
    applyingSchema ||
    synthesizing ||
    indexBusy ||
    benchmarkRunning ||
    engineStatus !== 'ready';
  const engineReady = !anyBusy;
  const totalLiveRows =
    schema?.tables.reduce((acc, t) => acc + t.rowCount, 0) ?? 0;
  const customIndexCount =
    schema?.indexes.filter((idx) => !idx.isPrimary && !idx.isConstraintBacked)
      .length ?? 0;

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-4 md:p-6">
      {/* Module Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500 to-indigo-600 text-white shadow-sm">
              <FlaskConical className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-white">
                Schema Sandbox
              </h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Clone the Shape, Not the Data - paste your DDL, synthesize realistic skewed rows, create custom indexes, and run live A/B EXPLAIN benchmarks locally.
              </p>
            </div>
          </div>
        </div>

        {/* Status Pill + Reset Sandbox */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            data-testid="sandbox-engine-status"
            title={postgresVersion}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-semibold ${
              engineStatus === 'ready'
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : engineStatus === 'error'
                  ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
          >
            {engineStatus === 'ready' ? (
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            ) : engineStatus === 'error' ? (
              <AlertCircle className="h-3.5 w-3.5 text-rose-500" />
            ) : (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-amber-500" />
            )}
            <span>
              {engineStatus === 'ready'
                ? 'Local Postgres WASM Ready - 100% In-Browser'
                : engineStatus === 'restarting'
                  ? 'Restarting local Postgres WASM engine...'
                  : engineStatus === 'error'
                    ? 'Local Postgres WASM Engine Error'
                    : 'Loading local Postgres WASM engine...'}
            </span>
          </div>

          <button
            type="button"
            onClick={() => void handleResetSandbox()}
            disabled={engineStatus === 'restarting'}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset Sandbox</span>
          </button>
        </div>
      </div>

      {/* Engine Initialization Error Banner */}
      {engineError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
          <div>
            <strong>WASM Engine Error:</strong> {engineError}
          </div>
        </div>
      )}

      {/* Live Sandbox Telemetry Strip */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-slate-600 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300">
          <Cpu className="h-3.5 w-3.5 text-cyan-500" />
          {postgresVersion}
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-slate-600 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300">
          <Table2 className="h-3.5 w-3.5 text-indigo-500" />
          {schema?.tables.length ?? 0} tables
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-slate-600 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300">
          <Database className="h-3.5 w-3.5 text-emerald-500" />
          {totalLiveRows.toLocaleString('en-US')} synthetic rows
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-mono text-slate-600 dark:border-slate-800 dark:bg-[#111827] dark:text-slate-300">
          <Layers className="h-3.5 w-3.5 text-amber-500" />
          {customIndexCount} custom{' '}
          {customIndexCount === 1 ? 'index' : 'indexes'}
        </span>
      </div>

      {/* Step 1: DDL Editor + Live Schema Tree */}
      <SchemaStepPanel
        ddl={ddl}
        onChangeDdl={handleChangeDdl}
        sanitizerEnabled={sanitizerEnabled}
        onToggleSanitizer={setSanitizerEnabled}
        activePresetId={activePresetId}
        onLoadPreset={handleLoadPreset}
        onApplySchema={() => void handleApplySchema()}
        applying={applyingSchema}
        engineReady={engineReady}
        schema={schema}
        lastApplyMs={lastApplyMs}
        error={schemaError}
      />

      {/* Step 2: Smart Synthetic Data Generator */}
      <SynthesizerPanel
        tables={schema?.tables ?? []}
        rowCounts={rowCounts}
        onChangeRowCount={handleChangeRowCount}
        distribution={distribution}
        onChangeDistribution={setDistribution}
        nullRatio={nullRatio}
        onChangeNullRatio={setNullRatio}
        onSynthesize={() => void handleSynthesize()}
        synthesizing={synthesizing}
        engineReady={engineReady}
        lastResult={synthResult}
        error={synthError}
      />

      {/* Step 3A: Custom Index Console */}
      <IndexConsolePanel
        indexDdl={indexDdl}
        onChangeIndexDdl={setIndexDdl}
        indexes={schema?.indexes ?? []}
        onRunIndexDdl={() => void handleRunIndexDdl()}
        onDropIndex={(s, idx) => void handleDropIndex(s, idx)}
        onRunAnalyze={() => void handleRunAnalyze()}
        busy={indexBusy}
        engineReady={engineReady}
        lastMessage={indexMessage}
        error={indexError}
      />

      {/* Step 3B: Side-by-Side A/B Query Benchmarker */}
      <SandboxBenchmarkPanel
        mode={mode}
        onChangeMode={setMode}
        iterations={iterations}
        onChangeIterations={setIterations}
        queryA={queryA}
        queryB={queryB}
        queryALabel={queryALabel}
        queryBLabel={queryBLabel}
        onChangeQueryA={setQueryA}
        onChangeQueryB={setQueryB}
        onSwapQueries={handleSwapQueries}
        plannerSettings={plannerSettings}
        onChangePlannerSettings={setPlannerSettings}
        onRunBenchmark={() => void handleRunBenchmark()}
        running={benchmarkRunning}
        engineReady={engineReady}
        hasTables={(schema?.tables.length ?? 0) > 0}
        scenarioNote={scenarioNote}
        result={benchmarkResult}
        error={benchmarkError}
      />
    </div>
  );
}

export default SchemaSandboxPage;
