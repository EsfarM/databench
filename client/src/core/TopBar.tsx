import { Database, HardDrive, Sparkles, Table2 } from 'lucide-react';
import type { HealthResponse } from '../types/databench';
import { ThemeToggle } from './ThemeToggle';

interface TopBarProps {
  health: HealthResponse | null;
  healthError: string | null;
  onQuickLoadChallenge: () => void;
}

export function TopBar({
  health,
  healthError,
  onQuickLoadChallenge,
}: TopBarProps) {
  const db = health?.database;

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800/80 dark:bg-[#0e1420]/90">
      {/* Live Postgres status metrics */}
      <div className="flex min-w-0 flex-wrap items-center gap-2 text-xs">
        <div className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-medium text-slate-700 dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-200">
          <span
            className={`h-2 w-2 rounded-full ${
              db?.connected
                ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]'
                : healthError
                  ? 'bg-rose-500'
                  : 'animate-pulse bg-amber-400'
            }`}
          />
          <Database className="h-3.5 w-3.5 text-cyan-600 dark:text-cyan-400" />
          <span className="font-mono">
            {db?.connected
              ? `PostgreSQL ${db.postgresVersion.split(' ')[0]}`
              : healthError
                ? 'Disconnected'
                : 'Connecting...'}
          </span>
        </div>

        {db?.connected && (
          <>
            <div className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-600 sm:inline-flex dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300">
              <Table2 className="h-3.5 w-3.5 text-indigo-500 dark:text-indigo-400" />
              <span>{db.totalWarehouseRows.toLocaleString('en-US')} rows</span>
            </div>
            <div className="hidden items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-slate-600 md:inline-flex dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300">
              <HardDrive className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{db.databaseSizePretty}</span>
            </div>
          </>
        )}
      </div>

      {/* Actions */}
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onQuickLoadChallenge}
          className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 transition hover:bg-cyan-500/20 dark:border-cyan-400/30 dark:bg-cyan-500/15 dark:text-cyan-300 dark:hover:bg-cyan-500/25"
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>Load Challenge</span>
        </button>
        <ThemeToggle />
      </div>
    </header>
  );
}
