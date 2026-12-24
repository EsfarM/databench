import { Check, Sparkles, X, Zap } from 'lucide-react';
import type { SqlChallenge } from '../../types/databench';

interface ChallengePickerProps {
  open: boolean;
  challenges: SqlChallenge[];
  activeChallengeId: string | null;
  onSelect: (challenge: SqlChallenge) => void;
  onClose: () => void;
}

function difficultyBadge(difficulty: SqlChallenge['difficulty']): string {
  switch (difficulty) {
    case 'Beginner':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
    case 'Intermediate':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300';
    case 'Advanced':
      return 'bg-rose-500/15 text-rose-700 dark:text-rose-300';
  }
}

export function ChallengePicker({
  open,
  challenges,
  activeChallengeId,
  onSelect,
  onClose,
}: ChallengePickerProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Select SQL Optimization Challenge"
    >
      <div className="flex max-h-[85vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0e1420]">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
              <Sparkles className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                SQL Optimization Challenges
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Load a realistic warehouse bottleneck with starter Query A and Query B templates.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close challenge picker"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 overflow-y-auto p-5 md:grid-cols-2">
          {challenges.map((ch) => {
            const isSelected = ch.id === activeChallengeId;
            return (
              <button
                key={ch.id}
                type="button"
                onClick={() => {
                  onSelect(ch);
                  onClose();
                }}
                className={`group flex flex-col justify-between rounded-xl border p-4 text-left transition ${
                  isSelected
                    ? 'border-cyan-500 bg-cyan-500/[0.06] ring-1 ring-cyan-500/40'
                    : 'border-slate-200 bg-slate-50/50 hover:border-cyan-500/50 hover:bg-white dark:border-slate-800 dark:bg-slate-900/50 dark:hover:bg-slate-900'
                }`}
              >
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {ch.category}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${difficultyBadge(
                          ch.difficulty
                        )}`}
                      >
                        {ch.difficulty}
                      </span>
                      {isSelected && (
                        <span className="inline-flex items-center gap-0.5 rounded-full bg-cyan-500 px-2 py-0.5 text-[10px] font-semibold text-white">
                          <Check className="h-2.5 w-2.5" />
                          Loaded
                        </span>
                      )}
                    </div>
                  </div>

                  <h3 className="mt-1.5 text-sm font-semibold text-slate-900 group-hover:text-cyan-700 dark:text-white dark:group-hover:text-cyan-300">
                    {ch.title}
                  </h3>

                  <p className="mt-1.5 text-xs leading-relaxed text-slate-600 dark:text-slate-400">
                    {ch.scenario}
                  </p>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-2.5 dark:border-slate-800">
                  <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                    <Zap className="h-3 w-3" />
                    Target: {ch.targetSpeedup}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {ch.recommendedIndexes.length} suggested{' '}
                    {ch.recommendedIndexes.length === 1 ? 'index' : 'indexes'}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
