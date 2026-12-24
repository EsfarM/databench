import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { PostgreSQL, sql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import { ArrowLeftRight, Lock, RotateCcw } from 'lucide-react';
import { useTheme } from '../../core/ThemeContext';

interface EditorPanelProps {
  mode: 'ab' | 'single';
  queryA: string;
  queryB: string;
  onChangeA: (value: string) => void;
  onChangeB: (value: string) => void;
  onSwapQueries: () => void;
  onResetQueries?: () => void;
  hasActiveChallenge: boolean;
}

export function EditorPanel({
  mode,
  queryA,
  queryB,
  onChangeA,
  onChangeB,
  onSwapQueries,
  onResetQueries,
  hasActiveChallenge,
}: EditorPanelProps) {
  const { theme } = useTheme();
  const sqlExtension = useMemo(() => [sql({ dialect: PostgreSQL })], []);

  return (
    <section
      aria-label="SQL Query Editors"
      className={`grid gap-4 ${mode === 'ab' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}
    >
      {/* Query A (Baseline) */}
      <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-900/70">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-amber-500/15 font-mono text-[11px] font-bold text-amber-700 dark:text-amber-300">
              A
            </span>
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
              {mode === 'ab' ? 'Query A (Baseline)' : 'SQL Query'}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-400">
              <Lock className="h-2.5 w-2.5" />
              READ ONLY
            </span>
          </div>
          <div className="flex items-center gap-1.5">
            {mode === 'ab' && (
              <button
                type="button"
                onClick={onSwapQueries}
                title="Swap Query A and Query B"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <ArrowLeftRight className="h-3 w-3" />
                <span>Swap</span>
              </button>
            )}
            {hasActiveChallenge && onResetQueries && (
              <button
                type="button"
                onClick={onResetQueries}
                title="Reset to challenge starter SQL"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>
        <div className="min-h-[210px] flex-1">
          <CodeMirror
            value={queryA}
            height="220px"
            theme={theme === 'dark' ? oneDark : 'light'}
            extensions={sqlExtension}
            onChange={onChangeA}
            basicSetup={{
              lineNumbers: true,
              foldGutter: true,
              highlightActiveLine: true,
              autocompletion: true,
            }}
          />
        </div>
      </div>

      {/* Query B (Optimized) */}
      {mode === 'ab' && (
        <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]">
          <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-3.5 py-2 dark:border-slate-800 dark:bg-slate-900/70">
            <div className="flex items-center gap-2">
              <span className="inline-flex h-5 w-5 items-center justify-center rounded bg-emerald-500/15 font-mono text-[11px] font-bold text-emerald-700 dark:text-emerald-300">
                B
              </span>
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                Query B (Optimized)
              </span>
              <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/20 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-700 dark:text-emerald-300">
                CANDIDATE
              </span>
            </div>
            <span className="font-mono text-[11px] text-slate-400">
              PostgreSQL 16
            </span>
          </div>
          <div className="min-h-[210px] flex-1">
            <CodeMirror
              value={queryB}
              height="220px"
              theme={theme === 'dark' ? oneDark : 'light'}
              extensions={sqlExtension}
              onChange={onChangeB}
              basicSetup={{
                lineNumbers: true,
                foldGutter: true,
                highlightActiveLine: true,
                autocompletion: true,
              }}
            />
          </div>
        </div>
      )}
    </section>
  );
}
