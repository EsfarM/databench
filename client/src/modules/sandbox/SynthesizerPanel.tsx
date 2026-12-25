import { useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Code2,
  Database,
  Loader2,
  Sparkles,
} from 'lucide-react';
import {
  buildSynthesizePlan,
  ROW_COUNT_PRESETS,
  SOFT_ROW_GUARDRAIL,
  topologicalSortTables,
} from './dataSynthesizer';
import type {
  DistributionMode,
  NullRatio,
  SandboxTable,
  SynthesizeResult,
} from './types';

interface SynthesizerPanelProps {
  tables: SandboxTable[];
  rowCounts: Record<string, number>;
  onChangeRowCount: (qualifiedName: string, count: number) => void;
  distribution: DistributionMode;
  onChangeDistribution: (mode: DistributionMode) => void;
  nullRatio: NullRatio;
  onChangeNullRatio: (ratio: NullRatio) => void;
  onSynthesize: () => void;
  synthesizing: boolean;
  engineReady: boolean;
  lastResult: SynthesizeResult | null;
  error: string | null;
}

function formatShortPreset(n: number): string {
  return `${Math.round(n / 1000)}k`;
}

export function SynthesizerPanel({
  tables,
  rowCounts,
  onChangeRowCount,
  distribution,
  onChangeDistribution,
  nullRatio,
  onChangeNullRatio,
  onSynthesize,
  synthesizing,
  engineReady,
  lastResult,
  error,
}: SynthesizerPanelProps) {
  const [showGeneratedSql, setShowGeneratedSql] = useState(false);

  const topo = useMemo(() => topologicalSortTables(tables), [tables]);

  const previewPlan = useMemo(
    () =>
      buildSynthesizePlan(tables, {
        rowCounts,
        distribution,
        nullRatio,
      }),
    [tables, rowCounts, distribution, nullRatio]
  );

  const exceedsGuardrail = previewPlan.totalTargetRows > SOFT_ROW_GUARDRAIL;

  return (
    <section
      aria-label="Step 2: Synthetic Data Generator"
      className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-indigo-500/15 font-mono text-xs font-bold text-indigo-700 dark:text-indigo-300">
            2
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Smart Synthetic Data Generator
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Topologically sorted set-based <code className="font-mono">generate_series</code> seeding with FK integrity, skew control, and automatic <code className="font-mono">ANALYZE</code>.
            </p>
          </div>
        </div>

        {/* Distribution & NULL controls */}
        <div className="flex flex-wrap items-center gap-3 text-xs">
          {/* Distribution Toggle */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Distribution:
            </span>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800">
              <button
                type="button"
                onClick={() => onChangeDistribution('uniform')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  distribution === 'uniform'
                    ? 'bg-cyan-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                Uniform
              </button>
              <button
                type="button"
                onClick={() => onChangeDistribution('skewed')}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  distribution === 'skewed'
                    ? 'bg-cyan-600 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                }`}
              >
                Skewed (80/20)
              </button>
            </div>
          </div>

          {/* NULL Ratio Selector */}
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              NULL Ratio:
            </span>
            <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-slate-700 dark:bg-slate-800">
              {([0, 0.1, 0.3] as const).map((ratio) => (
                <button
                  key={ratio}
                  type="button"
                  onClick={() => onChangeNullRatio(ratio)}
                  className={`rounded-md px-2 py-1 font-mono text-[11px] font-medium transition ${
                    nullRatio === ratio
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 dark:text-slate-300 dark:hover:text-white'
                  }`}
                >
                  {Math.round(ratio * 100)}%
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {tables.length === 0 ? (
        <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
          Apply a schema in Step 1 to configure row counts and synthesize realistic test rows.
        </div>
      ) : (
        <div className="space-y-4 p-4">
          {/* Topological insertion order strip */}
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2 text-[11px] dark:border-slate-800 dark:bg-slate-900/50">
            <span className="font-semibold text-slate-600 dark:text-slate-300">
              FK Seed Order:
            </span>
            {topo.ordered.map((tbl, idx) => (
              <span key={tbl.qualifiedName} className="inline-flex items-center gap-1.5">
                <span className="rounded bg-white px-2 py-0.5 font-mono font-medium text-slate-800 ring-1 ring-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:ring-slate-700">
                  {idx + 1}. {tbl.name}
                </span>
                {idx < topo.ordered.length - 1 && (
                  <span className="text-slate-400">-&gt;</span>
                )}
              </span>
            ))}
          </div>

          {/* Per-table row count controls */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
            {topo.ordered.map((tbl, idx) => {
              const targetCount = rowCounts[tbl.qualifiedName] ?? 10_000;
              const lastStat = lastResult?.tables.find(
                (t) => t.qualifiedName === tbl.qualifiedName
              );
              const isParent = tables.some((other) =>
                other.foreignKeys.some(
                  (fk) =>
                    `${fk.referencedSchema}.${fk.referencedTable}` === tbl.qualifiedName &&
                    other.qualifiedName !== tbl.qualifiedName
                )
              );

              return (
                <div
                  key={tbl.qualifiedName}
                  className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50/40 p-3 dark:border-slate-800 dark:bg-slate-900/40"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[10px] font-bold text-slate-400">
                          #{idx + 1}
                        </span>
                        <span className="truncate font-mono text-xs font-semibold text-slate-900 dark:text-white">
                          {tbl.name}
                        </span>
                        <span
                          className={`rounded-full px-1.5 py-0.5 text-[9px] font-semibold uppercase ${
                            isParent
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                          }`}
                        >
                          {isParent ? 'Parent' : 'Fact'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                        {tbl.columns.length} cols
                        {tbl.foreignKeys.length > 0
                          ? ` | ${tbl.foreignKeys.length} FK${tbl.foreignKeys.length > 1 ? 's' : ''}`
                          : ''}
                      </div>
                    </div>

                    <input
                      type="number"
                      min={0}
                      max={500000}
                      step={500}
                      value={targetCount}
                      aria-label={`Row count for ${tbl.name}`}
                      onChange={(e) => {
                        const parsed = Number.parseInt(e.target.value, 10);
                        onChangeRowCount(
                          tbl.qualifiedName,
                          Number.isFinite(parsed) && parsed >= 0 ? parsed : 0
                        );
                      }}
                      className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 text-right font-mono text-xs font-semibold text-slate-800 focus:border-cyan-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    />
                  </div>

                  {/* Quick presets */}
                  <div className="mt-2.5 flex flex-wrap items-center gap-1">
                    {ROW_COUNT_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => onChangeRowCount(tbl.qualifiedName, preset)}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium transition ${
                          targetCount === preset
                            ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                            : 'border-slate-200 bg-white text-slate-500 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400 dark:hover:text-white'
                        }`}
                      >
                        {formatShortPreset(preset)}
                      </button>
                    ))}
                  </div>

                  {/* Post-synthesis metrics for this table */}
                  {lastStat && (
                    <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/80 pt-2 font-mono text-[10px] text-slate-500 dark:border-slate-800 dark:text-slate-400">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        {lastStat.rowCount.toLocaleString('en-US')} rows
                      </span>
                      <span>
                        {lastStat.durationMs.toFixed(0)} ms | {lastStat.totalSizePretty}
                      </span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Guardrail warning above 150,000 total rows */}
          {exceedsGuardrail && (
            <div
              role="status"
              className="flex items-start gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <div>
                <strong>Browser Memory Guardrail:</strong> Target total of{' '}
                <span className="font-mono font-semibold">
                  {previewPlan.totalTargetRows.toLocaleString('en-US')}
                </span>{' '}
                rows exceeds the recommended{' '}
                <span className="font-mono">150,000</span>-row guideline for in-browser WASM Postgres. Generation will still run, but may use more browser memory and take longer.
              </div>
            </div>
          )}

          {/* Action bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-3 text-xs">
              <span className="inline-flex items-center gap-1.5 font-mono text-slate-600 dark:text-slate-300">
                <Database className="h-3.5 w-3.5 text-indigo-500" />
                Target:{' '}
                <strong>
                  {previewPlan.totalTargetRows.toLocaleString('en-US')} rows
                </strong>
              </span>

              {lastResult && (
                <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Seeded &amp; ANALYZEd {lastResult.totalRows.toLocaleString('en-US')} rows in{' '}
                  {lastResult.totalDurationMs.toFixed(0)} ms
                </span>
              )}

              <button
                type="button"
                onClick={() => setShowGeneratedSql((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
              >
                <Code2 className="h-3.5 w-3.5" />
                <span>{showGeneratedSql ? 'Hide' : 'Inspect'} Generated SQL</span>
                {showGeneratedSql ? (
                  <ChevronUp className="h-3 w-3" />
                ) : (
                  <ChevronDown className="h-3 w-3" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={onSynthesize}
              disabled={!engineReady || synthesizing || previewPlan.totalTargetRows === 0}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-indigo-600 to-cyan-600 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:from-indigo-500 hover:to-cyan-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {synthesizing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Sparkles className="h-3.5 w-3.5" />
              )}
              <span>{synthesizing ? 'Synthesizing Rows...' : 'Synthesize Rows'}</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-500/25 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-800 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <span className="font-mono leading-relaxed">{error}</span>
            </div>
          )}

          {/* Collapsible Generated SQL preview */}
          {showGeneratedSql && (
            <pre className="max-h-64 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-[#0b0f17] dark:text-slate-300">
              {[
                previewPlan.truncateSql,
                ...previewPlan.tablePlans.flatMap((tp) => [
                  `-- ${tp.qualifiedName} (${tp.rowCount.toLocaleString('en-US')} rows)`,
                  tp.insertSql,
                  ...tp.postInsertSql,
                  tp.analyzeSql,
                ]),
              ]
                .filter(Boolean)
                .join('\n\n')}
            </pre>
          )}
        </div>
      )}
    </section>
  );
}
