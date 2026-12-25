import { useMemo, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { PostgreSQL, sql } from '@codemirror/lang-sql';
import { oneDark } from '@codemirror/theme-one-dark';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  KeyRound,
  Link2,
  Loader2,
  Play,
  ShieldCheck,
  Sparkles,
  Table2,
} from 'lucide-react';
import { useTheme } from '../../core/ThemeContext';
import { sanitizeDdl } from './ddlSanitizer';
import { SCHEMA_PRESETS, type SchemaPreset } from './schemaPresets';
import type { SandboxSchemaSnapshot } from './types';

interface SchemaStepPanelProps {
  ddl: string;
  onChangeDdl: (value: string) => void;
  sanitizerEnabled: boolean;
  onToggleSanitizer: (enabled: boolean) => void;
  activePresetId: string | null;
  onLoadPreset: (preset: SchemaPreset) => void;
  onApplySchema: () => void;
  applying: boolean;
  engineReady: boolean;
  schema: SandboxSchemaSnapshot | null;
  lastApplyMs: number | null;
  error: string | null;
}

export function SchemaStepPanel({
  ddl,
  onChangeDdl,
  sanitizerEnabled,
  onToggleSanitizer,
  activePresetId,
  onLoadPreset,
  onApplySchema,
  applying,
  engineReady,
  schema,
  lastApplyMs,
  error,
}: SchemaStepPanelProps) {
  const { theme } = useTheme();
  const sqlExtension = useMemo(() => [sql({ dialect: PostgreSQL })], []);
  const [expandedTables, setExpandedTables] = useState<Record<string, boolean>>({});

  const sanitizePreview = useMemo(
    () => sanitizeDdl(ddl, sanitizerEnabled),
    [ddl, sanitizerEnabled]
  );

  const toggleTable = (qualifiedName: string) => {
    setExpandedTables((prev) => ({
      ...prev,
      [qualifiedName]: !(prev[qualifiedName] ?? true),
    }));
  };

  return (
    <section
      aria-label="Step 1: Schema DDL"
      className="rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-[#111827]"
    >
      {/* Section Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-cyan-500/15 font-mono text-xs font-bold text-cyan-700 dark:text-cyan-300">
            1
          </span>
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Paste Your DDL or Load a Schema Preset
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Clone the table shape only. Zero production data and zero database credentials ever leave your browser.
            </p>
          </div>
        </div>

        {/* 1-click Schema Presets */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="mr-1 inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 dark:text-slate-400">
            <Sparkles className="h-3 w-3 text-cyan-500" />
            Presets:
          </span>
          {SCHEMA_PRESETS.map((preset) => {
            const isActive = activePresetId === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onLoadPreset(preset)}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  isActive
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:border-cyan-400/40 dark:text-cyan-300'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900 dark:border-slate-700 dark:bg-slate-800/80 dark:text-slate-300 dark:hover:border-slate-600 dark:hover:text-white'
                }`}
              >
                {preset.name}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 divide-y divide-slate-200 lg:grid-cols-12 lg:divide-x lg:divide-y-0 dark:divide-slate-800">
        {/* Left: DDL Editor + Sanitizer + Apply */}
        <div className="flex flex-col lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-4 py-2 text-xs dark:border-slate-800">
            <label className="inline-flex cursor-pointer items-center gap-2 select-none text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={sanitizerEnabled}
                onChange={(e) => onToggleSanitizer(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500 dark:border-slate-600 dark:bg-slate-800"
              />
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              <span className="font-medium">pg_dump Sanitizer</span>
              <span className="hidden text-[11px] text-slate-400 sm:inline">
                (strips SET, set_config, OWNER TO, TABLESPACE, CREATE EXTENSION)
              </span>
            </label>

            {sanitizerEnabled && sanitizePreview.removedCount > 0 && (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                Auto-strips {sanitizePreview.removedCount}{' '}
                {sanitizePreview.removedCount === 1 ? 'directive' : 'directives'}
              </span>
            )}
          </div>

          <div className="min-h-[250px] flex-1">
            <CodeMirror
              value={ddl}
              height="270px"
              theme={theme === 'dark' ? oneDark : 'light'}
              extensions={sqlExtension}
              onChange={onChangeDdl}
              basicSetup={{
                lineNumbers: true,
                foldGutter: true,
                highlightActiveLine: true,
                autocompletion: true,
              }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-slate-50/70 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {lastApplyMs !== null && schema ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Applied {schema.tables.length}{' '}
                  {schema.tables.length === 1 ? 'table' : 'tables'} in{' '}
                  <strong className="font-mono">{lastApplyMs.toFixed(1)} ms</strong>
                </span>
              ) : (
                <span>Paste CREATE TABLE DDL or pg_dump --schema-only output, then apply.</span>
              )}
            </div>

            <button
              type="button"
              onClick={onApplySchema}
              disabled={!engineReady || applying || !ddl.trim()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:from-cyan-500 hover:to-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {applying ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Play className="h-3.5 w-3.5" />
              )}
              <span>{applying ? 'Applying Schema...' : 'Apply Schema'}</span>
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

        {/* Right: Introspected Live Schema Tree */}
        <div className="flex flex-col lg:col-span-5">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2 text-xs dark:border-slate-800">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
              <Database className="h-3.5 w-3.5 text-indigo-500" />
              Live Schema Tree
            </span>
            <span className="font-mono text-[11px] text-slate-400">
              {schema
                ? `${schema.tables.length} tables, ${schema.indexes.length} indexes`
                : 'No schema applied'}
            </span>
          </div>

          <div className="max-h-[325px] flex-1 overflow-y-auto p-3">
            {!schema || schema.tables.length === 0 ? (
              <div className="flex h-full min-h-[220px] flex-col items-center justify-center rounded-lg border border-dashed border-slate-200 p-6 text-center dark:border-slate-800">
                <Table2 className="h-7 w-7 text-slate-300 dark:text-slate-600" />
                <p className="mt-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                  No tables in sandbox yet
                </p>
                <p className="mt-1 text-[11px] text-slate-400 dark:text-slate-500">
                  Click Apply Schema to execute your DDL inside local PGlite and introspect columns, constraints, and indexes.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                {schema.tables.map((tbl) => {
                  const isOpen = expandedTables[tbl.qualifiedName] ?? true;
                  const fkByCol = new Map(
                    tbl.foreignKeys.map((fk) => [fk.columnName, fk])
                  );

                  return (
                    <div
                      key={tbl.qualifiedName}
                      className="overflow-hidden rounded-lg border border-slate-200 bg-slate-50/50 dark:border-slate-800 dark:bg-slate-900/40"
                    >
                      <button
                        type="button"
                        onClick={() => toggleTable(tbl.qualifiedName)}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-slate-100/80 dark:hover:bg-slate-800/60"
                      >
                        <div className="flex min-w-0 items-center gap-1.5">
                          {isOpen ? (
                            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          ) : (
                            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                          )}
                          <Table2 className="h-3.5 w-3.5 shrink-0 text-cyan-600 dark:text-cyan-400" />
                          <span className="truncate font-mono text-xs font-semibold text-slate-800 dark:text-slate-100">
                            {tbl.name}
                          </span>
                          {tbl.schema !== 'public' && (
                            <span className="rounded bg-slate-200 px-1 py-0.5 font-mono text-[10px] text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                              {tbl.schema}
                            </span>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-2 font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          <span>{tbl.rowCount.toLocaleString('en-US')} rows</span>
                          <span className="rounded bg-slate-200/70 px-1.5 py-0.5 dark:bg-slate-800">
                            {tbl.totalSizePretty}
                          </span>
                        </div>
                      </button>

                      {isOpen && (
                        <div className="border-t border-slate-200 bg-white px-3 py-1.5 dark:border-slate-800 dark:bg-[#0d1320]">
                          <ul className="divide-y divide-slate-100 dark:divide-slate-800/70">
                            {tbl.columns.map((col) => {
                              const fk = fkByCol.get(col.name);
                              return (
                                <li
                                  key={col.name}
                                  className="flex flex-wrap items-center justify-between gap-1.5 py-1 font-mono text-[11px]"
                                >
                                  <div className="flex min-w-0 items-center gap-1.5">
                                    <span className="truncate font-medium text-slate-800 dark:text-slate-200">
                                      {col.name}
                                    </span>
                                    {col.isPrimaryKey && (
                                      <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-0.5 text-[9px] font-bold text-amber-700 dark:text-amber-300">
                                        <KeyRound className="h-2.5 w-2.5" />
                                        PK
                                      </span>
                                    )}
                                    {fk && (
                                      <span className="inline-flex items-center gap-0.5 rounded bg-indigo-500/15 px-1 py-0.5 text-[9px] font-semibold text-indigo-700 dark:text-indigo-300">
                                        <Link2 className="h-2.5 w-2.5" />
                                        {fk.referencedTable}.{fk.referencedColumn}
                                      </span>
                                    )}
                                    {col.isUnique && !col.isPrimaryKey && (
                                      <span className="rounded bg-emerald-500/10 px-1 py-0.5 text-[9px] font-semibold text-emerald-700 dark:text-emerald-300">
                                        UQ
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                                    <span>{col.formattedType}</span>
                                    {!col.nullable && (
                                      <span className="text-slate-400 dark:text-slate-500">
                                        NOT NULL
                                      </span>
                                    )}
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
