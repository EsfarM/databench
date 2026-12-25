import { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Play,
  SlidersHorizontal,
  Table2,
  XCircle,
  Zap,
} from 'lucide-react';
import { EditorPanel } from '../sql-lab/EditorPanel';
import { PlanTreeDiff } from '../sql-lab/PlanTreeDiff';
import { computePlanDiffSummary } from '../plan-diff/planDiffMetrics';
import { PrMarkdownModal } from '../plan-diff/PrMarkdownModal';
import {
  DEFAULT_PLANNER_SETTINGS,
  type BenchmarkResponse,
  type PlannerSettings,
  type QueryBenchmarkMetrics,
} from '../../types/databench';

const PLANNER_TOGGLES: readonly {
  key: keyof PlannerSettings;
  label: string;
}[] = [
  { key: 'enable_seqscan', label: 'enable_seqscan' },
  { key: 'enable_indexscan', label: 'enable_indexscan' },
  { key: 'enable_bitmapscan', label: 'enable_bitmapscan' },
  { key: 'enable_hashjoin', label: 'enable_hashjoin' },
  { key: 'enable_mergejoin', label: 'enable_mergejoin' },
  { key: 'enable_nestloop', label: 'enable_nestloop' },
];

interface SandboxBenchmarkPanelProps {
  mode: 'ab' | 'single';
  onChangeMode: (mode: 'ab' | 'single') => void;
  iterations: 1 | 3;
  onChangeIterations: (iters: 1 | 3) => void;
  queryA: string;
  queryB: string;
  queryALabel: string;
  queryBLabel: string;
  onChangeQueryA: (val: string) => void;
  onChangeQueryB: (val: string) => void;
  onSwapQueries: () => void;
  plannerSettings: PlannerSettings;
  onChangePlannerSettings: (settings: PlannerSettings) => void;
  onRunBenchmark: () => void;
  running: boolean;
  engineReady: boolean;
  hasTables: boolean;
  scenarioNote: string | null;
  result: BenchmarkResponse | null;
  error: string | null;
}

function SandboxMetricCard({
  label,
  accent,
  metrics,
}: {
  label: string;
  accent: 'amber' | 'emerald';
  metrics: QueryBenchmarkMetrics;
}) {
  const maxIter = Math.max(
    ...metrics.iterations.map((i) => i.executionTimeMs),
    0.001
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex h-5 w-5 items-center justify-center rounded font-mono text-[11px] font-bold ${
              accent === 'amber'
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {accent === 'amber' ? 'A' : 'B'}
          </span>
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            {label}
          </span>
        </div>
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {metrics.plan.root.nodeType}
        </span>
      </div>

      <div className="mt-3 flex items-baseline gap-2">
        <span className="font-mono text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {metrics.medianExecutionMs.toFixed(2)}
        </span>
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          ms median
        </span>
        <span className="ml-auto font-mono text-[11px] text-slate-500 dark:text-slate-400">
          min {metrics.minExecutionMs.toFixed(2)} / max {metrics.maxExecutionMs.toFixed(2)} ms
        </span>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 font-mono text-[11px] dark:border-slate-800">
        <div>
          <div className="text-[10px] uppercase text-slate-400">Planning</div>
          <div className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">
            {metrics.medianPlanningMs.toFixed(2)} ms
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-400">Buffers Hit / Read</div>
          <div className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">
            {metrics.totalSharedHitBlocks.toLocaleString('en-US')} /{' '}
            <span
              className={
                metrics.totalSharedReadBlocks > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : ''
              }
            >
              {metrics.totalSharedReadBlocks.toLocaleString('en-US')}
            </span>
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-400">Rows Returned</div>
          <div className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">
            {metrics.actualRows.toLocaleString('en-US')}
          </div>
        </div>
      </div>

      {metrics.iterations.length > 1 && (
        <div className="mt-3 border-t border-slate-100 pt-2.5 dark:border-slate-800">
          <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
            <span>Cold vs. Warm Runs ({metrics.iterations.length} iterations)</span>
            <span className="font-mono">{metrics.cacheHitRatio}% cache hit</span>
          </div>
          <div className="flex items-end gap-1.5">
            {metrics.iterations.map((iter) => {
              const pct = Math.max(12, (iter.executionTimeMs / maxIter) * 100);
              return (
                <div
                  key={iter.iteration}
                  className="flex flex-1 flex-col items-center gap-1"
                  title={`Run #${iter.iteration}: ${iter.executionTimeMs.toFixed(2)} ms`}
                >
                  <div className="flex h-6 w-full items-end rounded bg-slate-100 p-0.5 dark:bg-slate-800/80">
                    <div
                      className={`w-full rounded-sm ${
                        accent === 'amber' ? 'bg-amber-500/80' : 'bg-emerald-500/80'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[9px] text-slate-400">
                    {iter.executionTimeMs.toFixed(1)}ms
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function SandboxBenchmarkPanel({
  mode,
  onChangeMode,
  iterations,
  onChangeIterations,
  queryA,
  queryB,
  queryALabel,
  queryBLabel,
  onChangeQueryA,
  onChangeQueryB,
  onSwapQueries,
  plannerSettings,
  onChangePlannerSettings,
  onRunBenchmark,
  running,
  engineReady,
  hasTables,
  scenarioNote,
  result,
  error,
}: SandboxBenchmarkPanelProps) {
  const [showPlannerControls, setShowPlannerControls] = useState(false);
  const [showPrModal, setShowPrModal] = useState(false);
  const [showSampleRows, setShowSampleRows] = useState(false);

  const disabledPlannerCount = PLANNER_TOGGLES.filter(
    (t) => !plannerSettings[t.key]
  ).length;

  const diffSummary = useMemo(() => {
    if (!result || !result.queryB) return null;
    return computePlanDiffSummary(result.queryA.plan, result.queryB.plan);
  }, [result]);

  return (
    <section aria-label="Step 3B: A/B Query Benchmarker" className="space-y-4">
      <div className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        {/* Header + Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-cyan-500/15 font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">
              3B
            </span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Side-by-Side A/B Query Benchmarker
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Runs <code className="font-mono">EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)</code> in a read-only transaction with SHA-256 output equivalence verification.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Mode toggle */}
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onChangeMode('ab')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  mode === 'ab'
                    ? 'bg-cyan-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                A/B Compare
              </button>
              <button
                type="button"
                onClick={() => onChangeMode('single')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  mode === 'single'
                    ? 'bg-cyan-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                Single Query
              </button>
            </div>

            {/* Iterations selector (1 or 3) */}
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5 text-xs dark:border-slate-700 dark:bg-slate-800">
              {([1, 3] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => onChangeIterations(n)}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium transition ${
                    iterations === n
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {n}x
                </button>
              ))}
            </div>

            {/* Planner switches button */}
            <button
              type="button"
              onClick={() => setShowPlannerControls((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                disabledPlannerCount > 0
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Planner</span>
              {disabledPlannerCount > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 py-0.2 font-mono text-[10px] font-bold text-white">
                  {disabledPlannerCount} off
                </span>
              )}
            </button>

            {/* Run Benchmark CTA */}
            <button
              type="button"
              onClick={onRunBenchmark}
              disabled={!engineReady || !hasTables || running || !queryA.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:from-cyan-500 hover:to-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {running ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>{running ? 'Running EXPLAIN...' : 'Run Benchmark'}</span>
            </button>
          </div>
        </div>

        {/* Optional scenario tip */}
        {scenarioNote && (
          <div className="border-b border-slate-200 bg-cyan-500/5 px-4 py-2 text-xs text-cyan-900 dark:border-slate-800 dark:text-cyan-200">
            <strong className="font-semibold">Tip:</strong> {scenarioNote}
          </div>
        )}

        {/* Collapsible SET LOCAL Planner Switches */}
        {showPlannerControls && (
          <div className="border-b border-slate-200 bg-slate-50/70 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-700 dark:text-slate-200">
                Per-Session Planner Switches (<code className="font-mono">SET LOCAL</code>)
              </span>
              <button
                type="button"
                onClick={() =>
                  onChangePlannerSettings({ ...DEFAULT_PLANNER_SETTINGS })
                }
                className="text-[11px] font-medium text-cyan-600 hover:underline dark:text-cyan-400"
              >
                Reset all to ON
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {PLANNER_TOGGLES.map((toggle) => {
                const enabled = plannerSettings[toggle.key];
                return (
                  <button
                    key={toggle.key}
                    type="button"
                    onClick={() =>
                      onChangePlannerSettings({
                        ...plannerSettings,
                        [toggle.key]: !enabled,
                      })
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 font-mono text-[11px] font-medium transition ${
                      enabled
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-700 line-through dark:text-rose-300'
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        enabled ? 'bg-emerald-500' : 'bg-rose-500'
                      }`}
                    />
                    <span>{toggle.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Dual CodeMirror Editors */}
        <div className="p-4">
          <EditorPanel
            mode={mode}
            queryA={queryA}
            queryB={queryB}
            onChangeA={onChangeQueryA}
            onChangeB={onChangeQueryB}
            onSwapQueries={onSwapQueries}
            hasActiveChallenge={false}
          />
        </div>

        {error && (
          <div
            role="alert"
            className="flex items-start gap-2 border-t border-rose-500/25 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
            <span className="font-mono leading-relaxed">{error}</span>
          </div>
        )}
      </div>

      {/* Results Area */}
      {result && (
        <div className="space-y-4">
          {/* Comparison & Equivalence Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex flex-wrap items-center gap-2.5">
              {result.comparison && (
                <div
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 font-mono text-xs font-bold ${
                    result.comparison.winner === 'B'
                      ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : result.comparison.winner === 'A'
                        ? 'border-amber-500/35 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                        : 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Zap className="h-3.5 w-3.5" />
                  {result.comparison.winner === 'B'
                    ? `Query B is ${result.comparison.speedupFactor}x faster (${Math.abs(result.comparison.percentChange).toFixed(1)}% faster)`
                    : result.comparison.winner === 'A'
                      ? `Query A is faster (${Math.abs(result.comparison.percentChange).toFixed(1)}% slower in B)`
                      : 'Similar execution time'}
                </div>
              )}

              {result.comparison && result.comparison.bufferDeltaBlocks !== 0 && (
                <span className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 font-mono text-[11px] font-semibold text-cyan-700 dark:text-cyan-300">
                  Buffers: {result.comparison.bufferDeltaBlocks > 0 ? '-' : '+'}
                  {Math.abs(result.comparison.bufferDeltaBlocks).toLocaleString('en-US')} blocks (
                  {result.comparison.bufferReductionPct > 0 ? '-' : '+'}
                  {Math.abs(result.comparison.bufferReductionPct).toFixed(1)}%)
                </span>
              )}

              {result.equivalence && (
                <div
                  title={result.equivalence.reason}
                  className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold ${
                    result.equivalence.matches
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : result.equivalence.inconclusive
                        ? 'border-amber-500/35 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        : 'border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {result.equivalence.matches ? (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  ) : result.equivalence.inconclusive ? (
                    <AlertCircle className="h-3.5 w-3.5" />
                  ) : (
                    <XCircle className="h-3.5 w-3.5" />
                  )}
                  <span>
                    {result.equivalence.matches
                      ? 'Output Matches'
                      : result.equivalence.inconclusive
                        ? 'Inconclusive (>5,000 unordered rows)'
                        : 'Output Differs'}
                  </span>
                  <span className="font-mono text-[10px] opacity-80">
                    ({result.equivalence.rowCountA} rows, #{result.equivalence.fingerprintA.slice(0, 8)})
                  </span>
                </div>
              )}

              {diffSummary &&
                diffSummary.transitions.map((t, idx) => (
                  <span
                    key={`${t.label}-${idx}`}
                    title={t.detail}
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-semibold ${
                      t.kind === 'improved'
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                        : t.kind === 'regressed'
                          ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                          : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                    }`}
                  >
                    {t.label}
                  </span>
                ))}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSampleRows((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>Sample Rows</span>
                {showSampleRows ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowPrModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 transition hover:bg-cyan-500/20 dark:border-cyan-400/30 dark:bg-cyan-500/15 dark:text-cyan-300"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Copy PR Markdown</span>
              </button>
            </div>
          </div>

          {/* Metric Cards */}
          <div
            className={`grid gap-4 ${
              result.queryB ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            <SandboxMetricCard
              label={queryALabel || 'Query A (Baseline)'}
              accent="amber"
              metrics={result.queryA}
            />
            {result.queryB && (
              <SandboxMetricCard
                label={queryBLabel || 'Query B (Optimized)'}
                accent="emerald"
                metrics={result.queryB}
              />
            )}
          </div>

          {/* Collapsible Sample Rows Preview */}
          {showSampleRows && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200">
                <span>
                  Sample Output Preview (first {result.queryA.sampleRows.length} rows of Query A)
                </span>
                <span className="font-mono text-[11px] font-normal text-slate-400">
                  SHA-256: {result.queryA.fingerprint}
                </span>
              </div>
              {result.queryA.sampleRows.length === 0 ? (
                <div className="p-4 text-xs text-slate-400">
                  Query returned 0 rows.
                </div>
              ) : (
                <div className="max-h-64 overflow-auto">
                  <table className="w-full text-left font-mono text-[11px]">
                    <thead className="sticky top-0 bg-slate-50 text-slate-500 dark:bg-slate-900 dark:text-slate-400">
                      <tr>
                        {result.queryA.columns.map((col) => (
                          <th
                            key={col}
                            className="border-b border-slate-200 px-3 py-1.5 font-semibold dark:border-slate-800"
                          >
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {result.queryA.sampleRows.map((row, idx) => (
                        <tr
                          key={idx}
                          className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40"
                        >
                          {result.queryA.columns.map((col) => (
                            <td
                              key={col}
                              className="max-w-xs truncate px-3 py-1.5 text-slate-700 dark:text-slate-200"
                            >
                              {row[col] === null || row[col] === undefined
                                ? 'NULL'
                                : typeof row[col] === 'object'
                                  ? JSON.stringify(row[col])
                                  : String(row[col])}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Shared Execution Plan Tree Diff & Bottleneck Insights */}
          <PlanTreeDiff
            planA={result.queryA.plan}
            planB={result.queryB?.plan ?? null}
            labelA={queryALabel || 'Query A (Baseline)'}
            labelB={queryBLabel || 'Query B (Optimized)'}
          />

          {/* Shared PR Markdown Modal */}
          <PrMarkdownModal
            open={showPrModal}
            onClose={() => setShowPrModal(false)}
            title="Schema Sandbox Benchmark Summary"
            labelA={queryALabel || 'Query A (Baseline)'}
            labelB={queryBLabel || 'Query B (Optimized)'}
            planA={result.queryA.plan}
            planB={result.queryB?.plan ?? null}
            sqlA={result.queryA.normalizedSql}
            sqlB={result.queryB?.normalizedSql}
            sourceLabel="DataBench Schema Sandbox (Local PGlite WASM)"
            equivalenceNote={
              result.equivalence
                ? result.equivalence.matches
                  ? `Output Matches (${result.equivalence.rowCountA} rows, SHA-256 ${result.equivalence.fingerprintA})`
                  : result.equivalence.inconclusive
                    ? `Inconclusive (${result.equivalence.reason})`
                    : `Output Differs (${result.equivalence.reason})`
                : undefined
            }
            iterationsNote={`Median of ${result.iterations} local WASM ${result.iterations === 1 ? 'run' : 'runs'}`}
          />
        </div>
      )}
    </section>
  );
}
