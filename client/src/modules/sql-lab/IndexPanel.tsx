import { Database, Loader2, RotateCcw, Sliders, Sparkles } from 'lucide-react';
import {
  DEFAULT_PLANNER_SETTINGS,
  type CuratedIndexStatus,
  type IndexKind,
  type PlannerSettings,
} from '../../types/databench';

interface IndexPanelProps {
  indexes: CuratedIndexStatus[];
  togglingIndexId: string | null;
  resettingIndexes: boolean;
  recommendedIndexIds: string[];
  onToggleIndex: (indexId: string, enabled: boolean) => void;
  onResetIndexes: () => void;
  plannerSettings: PlannerSettings;
  onChangePlannerSettings: (next: PlannerSettings) => void;
}

const KIND_LABELS: Record<IndexKind, { label: string; classes: string }> = {
  btree: {
    label: 'B-Tree',
    classes: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300',
  },
  composite: {
    label: 'Composite',
    classes: 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300',
  },
  partial: {
    label: 'Partial',
    classes: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  },
  covering: {
    label: 'Covering',
    classes: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
  },
  expression: {
    label: 'Expression',
    classes: 'bg-cyan-500/15 text-cyan-700 dark:text-cyan-300',
  },
};

const PLANNER_SWITCHES: {
  key: keyof PlannerSettings;
  label: string;
  hint: string;
}[] = [
  { key: 'enable_seqscan', label: 'enable_seqscan', hint: 'Sequential table scans' },
  { key: 'enable_indexscan', label: 'enable_indexscan', hint: 'Index scans & index-only scans' },
  { key: 'enable_bitmapscan', label: 'enable_bitmapscan', hint: 'Bitmap index + heap scans' },
  { key: 'enable_hashjoin', label: 'enable_hashjoin', hint: 'Hash joins' },
  { key: 'enable_mergejoin', label: 'enable_mergejoin', hint: 'Sort-merge joins' },
  { key: 'enable_nestloop', label: 'enable_nestloop', hint: 'Nested loop joins' },
];

export function IndexPanel({
  indexes,
  togglingIndexId,
  resettingIndexes,
  recommendedIndexIds,
  onToggleIndex,
  onResetIndexes,
  plannerSettings,
  onChangePlannerSettings,
}: IndexPanelProps) {
  const activeCount = indexes.filter((i) => i.enabled).length;
  const recommendedSet = new Set(recommendedIndexIds);

  const overriddenPlannerCount = PLANNER_SWITCHES.filter(
    (sw) => !plannerSettings[sw.key]
  ).length;

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
      {/* Allowlisted Index Playground (2 cols) */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 lg:col-span-2 dark:border-slate-800 dark:bg-[#111827]">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-cyan-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Curated Index Playground
            </h2>
            <span className="rounded-full bg-slate-100 px-2 py-0.5 font-mono text-[11px] font-medium text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              {activeCount} / {indexes.length} active
            </span>
          </div>

          <button
            type="button"
            onClick={onResetIndexes}
            disabled={resettingIndexes || activeCount === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {resettingIndexes ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5" />
            )}
            <span>Reset Indexes</span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
          {indexes.map((idx) => {
            const kindStyle = KIND_LABELS[idx.kind];
            const isRecommended = recommendedSet.has(idx.id);
            const isBusy = togglingIndexId === idx.id || resettingIndexes;

            return (
              <div
                key={idx.id}
                className={`flex flex-col justify-between rounded-lg border p-3 transition ${
                  idx.enabled
                    ? 'border-emerald-500/40 bg-emerald-500/[0.04] dark:border-emerald-500/35 dark:bg-emerald-500/[0.06]'
                    : isRecommended
                      ? 'border-cyan-500/35 bg-cyan-500/[0.03] dark:border-cyan-500/30 dark:bg-cyan-500/[0.05]'
                      : 'border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/40'
                }`}
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${kindStyle.classes}`}
                        >
                          {kindStyle.label}
                        </span>
                        <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          warehouse.{idx.table}
                        </span>
                        {isRecommended && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-cyan-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-700 dark:text-cyan-300">
                            <Sparkles className="h-2.5 w-2.5" />
                            Suggested
                          </span>
                        )}
                      </div>
                      <div className="mt-1 truncate font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {idx.name}
                      </div>
                      <div className="mt-0.5 truncate font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        {idx.columns}
                      </div>
                    </div>

                    <button
                      type="button"
                      role="switch"
                      aria-checked={idx.enabled}
                      aria-label={`Toggle index ${idx.name}`}
                      disabled={isBusy}
                      onClick={() => onToggleIndex(idx.id, !idx.enabled)}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition focus:outline-none focus:ring-2 focus:ring-cyan-500/50 disabled:opacity-50 ${
                        idx.enabled
                          ? 'bg-emerald-500'
                          : 'bg-slate-300 dark:bg-slate-700'
                      }`}
                    >
                      {togglingIndexId === idx.id ? (
                        <Loader2 className="mx-auto h-3 w-3 animate-spin text-white" />
                      ) : (
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition ${
                            idx.enabled ? 'translate-x-4.5 ml-0.5 translate-x-4' : 'translate-x-1'
                          }`}
                        />
                      )}
                    </button>
                  </div>

                  <p className="mt-1.5 text-[11px] leading-snug text-slate-500 dark:text-slate-400">
                    {idx.description}
                  </p>
                </div>

                {idx.enabled && (
                  <div className="mt-2 flex items-center gap-3 border-t border-emerald-500/15 pt-1.5 font-mono text-[10px] text-emerald-700 dark:text-emerald-300">
                    <span>Size: {idx.sizePretty}</span>
                    {idx.lastBuildTimeMs !== null && (
                      <span>Built in {idx.lastBuildTimeMs} ms</span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Per-Session Planner Switches (1 col) */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-indigo-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Planner Switches
            </h2>
          </div>
          {overriddenPlannerCount > 0 && (
            <button
              type="button"
              onClick={() => onChangePlannerSettings({ ...DEFAULT_PLANNER_SETTINGS })}
              className="text-[11px] font-medium text-cyan-600 hover:underline dark:text-cyan-400"
            >
              Reset ({overriddenPlannerCount})
            </button>
          )}
        </div>

        <p className="mb-3 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
          Applied via <code className="font-mono">SET LOCAL</code> inside each read-only transaction with zero cross-user impact.
        </p>

        <div className="space-y-2">
          {PLANNER_SWITCHES.map((sw) => {
            const enabled = plannerSettings[sw.key];
            return (
              <label
                key={sw.key}
                className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-slate-50/70 px-3 py-2 transition hover:border-slate-300 dark:border-slate-800 dark:bg-slate-900/40 dark:hover:border-slate-700"
              >
                <div className="min-w-0">
                  <div className="font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                    {sw.label}
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    {sw.hint}
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) =>
                    onChangePlannerSettings({
                      ...plannerSettings,
                      [sw.key]: e.target.checked,
                    })
                  }
                  className="h-4 w-4 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500 dark:border-slate-600 dark:bg-slate-800"
                />
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
}
