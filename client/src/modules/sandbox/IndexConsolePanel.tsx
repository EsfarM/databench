import { useMemo } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { PostgreSQL, sql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Layers,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useTheme } from '../../core/ThemeContext';
import type { SandboxIndex } from './types';

interface IndexConsolePanelProps {
  indexDdl: string;
  onChangeIndexDdl: (value: string) => void;
  indexes: SandboxIndex[];
  onRunIndexDdl: () => void;
  onDropIndex: (schema: string, indexName: string) => void;
  onRunAnalyze: () => void;
  busy: boolean;
  engineReady: boolean;
  lastMessage: string | null;
  error: string | null;
}

export function IndexConsolePanel({
  indexDdl,
  onChangeIndexDdl,
  indexes,
  onRunIndexDdl,
  onDropIndex,
  onRunAnalyze,
  busy,
  engineReady,
  lastMessage,
  error,
}: IndexConsolePanelProps) {
  const { theme } = useTheme();
  const sqlExtension = useMemo(() => [sql({ dialect: PostgreSQL })], []);

  const customIndexCount = indexes.filter(
    (idx) => !idx.isPrimary && !idx.isConstraintBacked
  ).length;

  return (
    <section
      aria-label="Custom Index Console"
      className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500/15 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
            3A
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Custom Index Console
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Full DDL freedom in your local WASM Postgres: run any <code className="font-mono">CREATE INDEX</code> (composite, partial, covering <code className="font-mono">INCLUDE</code>, expression, GIN) or drop indexes in 1 click.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 font-mono text-[11px] text-slate-600 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
            {customIndexCount} custom / {indexes.length} total
          </span>
          <button
            type="button"
            onClick={onRunAnalyze}
            disabled={!engineReady || busy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
            <span>ANALYZE</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
        {/* Left: Freeform CREATE / DROP INDEX Editor */}
        <div className="flex flex-col lg:col-span-5">
          <div className="border-b border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 dark:border-slate-800 dark:text-slate-300">
            Index DDL Statement
          </div>
          <div className="flex-1">
            <CodeMirror
              value={indexDdl}
              height="130px"
              theme={theme === 'dark' ? oneDark : 'light'}
              extensions={sqlExtension}
              onChange={onChangeIndexDdl}
              basicSetup={{
                lineNumbers: true,
                highlightActiveLine: true,
                autocompletion: true,
              }}
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="min-w-0 flex-1 text-[11px]">
              {lastMessage ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{lastMessage}</span>
                </span>
              ) : (
                <span className="text-slate-400">
                  Automatically runs ANALYZE after index build.
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={onRunIndexDdl}
              disabled={!engineReady || busy || !indexDdl.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>Run Index DDL</span>
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 border-t border-rose-500/25 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-200"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
              <span className="font-mono leading-relaxed">{error}</span>
            </div>
          )}
        </div>

        {/* Right: Active Indexes list with live sizes + 1-click Drop */}
        <div className="flex flex-col lg:col-span-7">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2 text-xs font-medium text-slate-600 dark:border-slate-800 dark:text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 text-cyan-500" />
              Active Indexes (pg_indexes + pg_relation_size)
            </span>
          </div>

          <div className="max-h-[210px] flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70">
            {indexes.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-400">
                No indexes found. Apply a schema in Step 1 first.
              </div>
            ) : (
              indexes.map((idx) => (
                <div
                  key={`${idx.schema}.${idx.indexName}`}
                  className="flex items-start justify-between gap-3 px-4 py-2.5 hover:bg-slate-50/70 dark:hover:bg-slate-800/30"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {idx.indexName}
                      </span>
                      <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                        {idx.tableName}
                      </span>
                      {idx.isPrimary ? (
                        <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          <KeyRound className="h-2.5 w-2.5" />
                          PRIMARY
                        </span>
                      ) : idx.isConstraintBacked ? (
                        <span
                          title={`Backed by table constraint ${idx.constraintName ?? idx.indexName}`}
                          className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:text-indigo-300"
                        >
                          UNIQUE CONSTRAINT
                        </span>
                      ) : idx.isUnique ? (
                        <span className="rounded bg-indigo-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                          UNIQUE
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          CUSTOM
                        </span>
                      )}
                      <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                        {idx.sizePretty}
                      </span>
                    </div>
                    <p className="mt-1 truncate font-mono text-[10px] text-slate-500 dark:text-slate-400" title={idx.definition}>
                      {idx.definition}
                    </p>
                  </div>

                  {!idx.isPrimary && !idx.isConstraintBacked && (
                    <button
                      type="button"
                      onClick={() => onDropIndex(idx.schema, idx.indexName)}
                      disabled={!engineReady || busy}
                      title={`Drop index ${idx.indexName}`}
                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-rose-500/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50 dark:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Drop</span>
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
