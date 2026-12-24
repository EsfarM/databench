import { useEffect, useState } from 'react';
import {
  Database,
  HardDrive,
  Key,
  Layers,
  Loader2,
  RefreshCw,
  Table2,
} from 'lucide-react';
import { api } from '../../api/client';
import type {
  WarehousePreviewResponse,
  WarehouseTableInfo,
} from '../../types/databench';

export function WarehouseExplorerPage() {
  const [tables, setTables] = useState<WarehouseTableInfo[]>([]);
  const [selectedTableName, setSelectedTableName] = useState<string>('orders');
  const [preview, setPreview] = useState<WarehousePreviewResponse | null>(null);
  const [loadingTables, setLoadingTables] = useState(true);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchTables = async () => {
    setLoadingTables(true);
    setError(null);
    try {
      const list = await api.getWarehouseTables();
      setTables(list);
      if (list.length > 0 && !list.some((t) => t.name === selectedTableName)) {
        setSelectedTableName(list[0].name);
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to load warehouse schema.'
      );
    } finally {
      setLoadingTables(false);
    }
  };

  useEffect(() => {
    void fetchTables();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!selectedTableName) return;
    let active = true;
    async function loadPreview() {
      setLoadingPreview(true);
      try {
        const res = await api.getWarehousePreview(selectedTableName);
        if (active) setPreview(res);
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to load table preview.'
          );
        }
      } finally {
        if (active) setLoadingPreview(false);
      }
    }
    void loadPreview();
    return () => {
      active = false;
    };
  }, [selectedTableName]);

  const selectedTable =
    tables.find((t) => t.name === selectedTableName) ?? tables[0] ?? null;

  const totalRows = tables.reduce((sum, t) => sum + t.rowCount, 0);

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div>
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-cyan-500" />
            <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Warehouse Explorer
            </h1>
            <span className="rounded-full bg-cyan-500/15 px-2.5 py-0.5 font-mono text-xs font-semibold text-cyan-700 dark:text-cyan-300">
              schema: warehouse
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Shared synthetic retail dataset ({totalRows.toLocaleString('en-US')} total rows across{' '}
            {tables.length} tables) powering SQL Performance Lab and upcoming ETL and Data Quality modules.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void fetchTables()}
          disabled={loadingTables}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loadingTables ? 'animate-spin' : ''}`} />
          <span>Refresh Catalog</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-700 dark:text-rose-200">
          {error}
        </div>
      )}

      {/* Table Selector Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {tables.map((t) => {
          const isSelected = t.name === selectedTable?.name;
          return (
            <button
              key={t.name}
              type="button"
              onClick={() => setSelectedTableName(t.name)}
              className={`rounded-xl border p-3.5 text-left transition ${
                isSelected
                  ? 'border-cyan-500 bg-cyan-500/[0.08] ring-1 ring-cyan-500/30'
                  : 'border-slate-200 bg-white hover:border-slate-300 dark:border-slate-800 dark:bg-[#111827] dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-semibold text-slate-900 dark:text-white">
                  {t.name}
                </span>
                <Table2 className="h-4 w-4 text-cyan-500" />
              </div>
              <div className="mt-2 font-mono text-lg font-bold text-slate-800 dark:text-slate-100">
                {t.rowCount.toLocaleString('en-US')}
              </div>
              <div className="mt-1 flex items-center justify-between font-mono text-[11px] text-slate-500 dark:text-slate-400">
                <span>{t.totalSizePretty}</span>
                <span>{t.indexes.length} idx</span>
              </div>
            </button>
          );
        })}
      </div>

      {selectedTable && (
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {/* Columns Schema Inspector */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <Layers className="h-4 w-4 text-indigo-500" />
                <span>warehouse.{selectedTable.name} Columns</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                Table: {selectedTable.tableSizePretty} | Indexes: {selectedTable.indexSizePretty}
              </span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs">
                <thead className="border-b border-slate-200 bg-slate-50/50 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
                  <tr>
                    <th className="px-4 py-2">Column</th>
                    <th className="px-4 py-2">Type</th>
                    <th className="px-4 py-2">Nullable</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {selectedTable.columns.map((col) => (
                    <tr key={col.name}>
                      <td className="px-4 py-2 font-medium text-slate-900 dark:text-slate-100">
                        <span className="inline-flex items-center gap-1.5">
                          {col.name}
                          {col.isPrimaryKey && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                              <Key className="h-2.5 w-2.5" />
                              PK
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="px-4 py-2 text-cyan-700 dark:text-cyan-300">
                        {col.dataType}
                      </td>
                      <td className="px-4 py-2 text-slate-500 dark:text-slate-400">
                        {col.nullable ? 'YES' : 'NOT NULL'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Active Indexes */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                <HardDrive className="h-4 w-4 text-emerald-500" />
                <span>Active Indexes ({selectedTable.indexes.length})</span>
              </div>
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Manage secondary indexes in SQL Performance Lab
              </span>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {selectedTable.indexes.map((idx) => (
                <div key={idx.name} className="p-3.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                        {idx.name}
                      </span>
                      {idx.isPrimary ? (
                        <span className="rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-amber-700 dark:text-amber-300">
                          PRIMARY KEY
                        </span>
                      ) : (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                          SECONDARY
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {idx.sizePretty}
                    </span>
                  </div>
                  <pre className="mt-1.5 overflow-x-auto rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-600 dark:bg-slate-900/80 dark:text-slate-300">
                    {idx.definition}
                  </pre>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Live 20-Row Preview */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-4 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            Live Preview: warehouse.{selectedTableName} (First 20 rows)
          </span>
          {loadingPreview && (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-500" />
          )}
        </div>
        <div className="overflow-x-auto">
          {preview && preview.rows.length > 0 ? (
            <table className="w-full text-left font-mono text-xs">
              <thead className="border-b border-slate-200 bg-slate-50/50 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
                <tr>
                  {preview.columns.map((col) => (
                    <th key={col} className="whitespace-nowrap px-3.5 py-2 font-semibold">
                      {col}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {preview.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    {preview.columns.map((col) => {
                      const val = row[col];
                      return (
                        <td
                          key={col}
                          className="whitespace-nowrap px-3.5 py-2 text-slate-700 dark:text-slate-300"
                        >
                          {val === null || val === undefined ? (
                            <span className="italic text-slate-400">NULL</span>
                          ) : (
                            String(val)
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
              {loadingPreview ? 'Fetching sample rows...' : 'No rows to display.'}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
