import {
  CheckCircle2,
  Clock,
  ExternalLink,
  History,
  X,
  XCircle,
} from 'lucide-react';
import type { SavedBenchmarkSummary } from '../../types/databench';

interface RunHistoryProps {
  open: boolean;
  runs: SavedBenchmarkSummary[];
  loading: boolean;
  onSelectRun: (runId: string) => void;
  onClose: () => void;
}

export function RunHistory({
  open,
  runs,
  loading,
  onSelectRun,
  onClose,
}: RunHistoryProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Recent Saved Benchmarks"
    >
      <div className="flex h-full w-full max-w-md flex-col border-l border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0e1420]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <History className="h-4 w-4 text-cyan-500" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Recent Benchmarks
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close history drawer"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4">
          {loading ? (
            <p className="text-center text-xs text-slate-500 dark:text-slate-400">
              Loading saved runs...
            </p>
          ) : runs.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 p-6 text-center text-xs text-slate-500 dark:border-slate-700 dark:text-slate-400">
              No saved benchmarks yet. Run an A/B comparison and click Save & Share to persist a permalink.
            </div>
          ) : (
            <div className="space-y-2.5">
              {runs.map((run) => (
                <button
                  key={run.id}
                  type="button"
                  onClick={() => {
                    onSelectRun(run.id);
                    onClose();
                  }}
                  className="group block w-full rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 text-left transition hover:border-cyan-500/50 hover:bg-white dark:border-slate-800 dark:bg-slate-900/50 dark:hover:bg-slate-900"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-slate-900 group-hover:text-cyan-600 dark:text-white dark:group-hover:text-cyan-300">
                        {run.title}
                      </div>
                      <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                        <Clock className="h-3 w-3" />
                        <span>{new Date(run.createdAt).toLocaleString()}</span>
                      </div>
                    </div>
                    <ExternalLink className="h-3.5 w-3.5 shrink-0 text-slate-400 group-hover:text-cyan-500" />
                  </div>

                  <div className="mt-2.5 flex flex-wrap items-center gap-2 font-mono text-[11px]">
                    {run.speedupFactor !== null && (
                      <span
                        className={`rounded-full px-2 py-0.5 font-semibold ${
                          run.speedupFactor >= 1.1
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : 'bg-slate-200 text-slate-700 dark:bg-slate-800 dark:text-slate-300'
                        }`}
                      >
                        {run.speedupFactor.toFixed(2)}x
                      </span>
                    )}

                    <span className="text-slate-500 dark:text-slate-400">
                      A: {run.medianAMs.toFixed(2)}ms
                      {run.medianBMs !== null ? ` / B: ${run.medianBMs.toFixed(2)}ms` : ''}
                    </span>

                    {run.equivalenceMatches !== null && (
                      <span
                        className={`inline-flex items-center gap-1 ${
                          run.equivalenceMatches
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {run.equivalenceMatches ? (
                          <CheckCircle2 className="h-3 w-3" />
                        ) : (
                          <XCircle className="h-3 w-3" />
                        )}
                        {run.equivalenceMatches ? 'Match' : 'Diff'}
                      </span>
                    )}
                  </div>

                  {run.activeIndexes.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-1">
                      {run.activeIndexes.map((idx) => (
                        <span
                          key={idx}
                          className="rounded bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-700 dark:text-indigo-300"
                        >
                          {idx}
                        </span>
                      ))}
                    </div>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
