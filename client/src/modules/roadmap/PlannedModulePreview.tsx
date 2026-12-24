import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Blocks,
  Database,
  GitBranch,
  ShieldCheck,
} from 'lucide-react';

interface PlannedModulePreviewProps {
  moduleId: 'etl-lab' | 'quality';
}

const MODULE_SPECS = {
  'etl-lab': {
    title: 'ETL Pipeline Lab',
    moduleNumber: 'Module 2',
    icon: GitBranch,
    accent: 'text-indigo-500',
    summary:
      'Interactive batch vs. incremental pipeline execution sandbox running directly against the shared warehouse PostgreSQL schema.',
    capabilities: [
      'Compare full-refresh loads against watermarked incremental MERGE / UPSERT pipelines on warehouse.orders and warehouse.shipments.',
      'Visualize stage-by-stage DAG latencies, row throughput, and idempotency checks across re-runs.',
      'Benchmark staging table COPY vs. batched inserts with automatic rollback isolation.',
    ],
    extensionPoints: [
      'Backend router mounted at server/src/modules/etl-lab/routes.ts via BACKEND_MODULES in server/src/app.ts.',
      'Frontend bundle isolated under client/src/modules/etl-lab/ and activated in client/src/core/moduleRegistry.ts.',
      'Persists pipeline run telemetry inside the shared workbench PostgreSQL schema.',
    ],
  },
  quality: {
    title: 'Data Quality Monitor',
    moduleNumber: 'Module 3',
    icon: ShieldCheck,
    accent: 'text-emerald-500',
    summary:
      'Automated data contract validation, null-ratio monitoring, and referential integrity checks over the shared warehouse tables.',
    capabilities: [
      'Run declarative rule suites (freshness, null-rate thresholds, accepted status enums, foreign-key orphans) across warehouse.* tables.',
      'Inject controlled synthetic anomalies (e.g., delayed shipments or negative unit prices) to test alert sensitivity.',
      'Track historical pass/fail trends and surface failing sample rows with zero impact on SQL Performance Lab.',
    ],
    extensionPoints: [
      'Backend router mounted at server/src/modules/quality/routes.ts via BACKEND_MODULES in server/src/app.ts.',
      'Frontend bundle isolated under client/src/modules/quality/ and activated in client/src/core/moduleRegistry.ts.',
      'Reads live metadata from warehouse.* and stores check snapshots in workbench.*',
    ],
  },
} as const;

export function PlannedModulePreview({ moduleId }: PlannedModulePreviewProps) {
  const spec = MODULE_SPECS[moduleId];
  const Icon = spec.icon;

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6 lg:p-10">
      <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-slate-100 dark:bg-slate-800">
              <Icon className={`h-6 w-6 ${spec.accent}`} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {spec.moduleNumber}
                </span>
                <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300">
                  Planned
                </span>
              </div>
              <h1 className="text-xl font-bold text-slate-900 dark:text-white">
                {spec.title}
              </h1>
            </div>
          </div>

          <Link
            to="/sql-lab"
            className="inline-flex items-center gap-1.5 rounded-lg bg-cyan-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-cyan-500"
          >
            <span>Open SQL Performance Lab</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </Link>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
          {spec.summary}
        </p>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Database className="h-3.5 w-3.5 text-cyan-500" />
              <span>Planned Capabilities</span>
            </div>
            <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {spec.capabilities.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-500" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-800 dark:bg-slate-900/50">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <Blocks className="h-3.5 w-3.5 text-indigo-500" />
              <span>Modular Integration Path</span>
            </div>
            <ul className="mt-3 space-y-2.5 font-mono text-[11px] leading-relaxed text-slate-600 dark:text-slate-300">
              {spec.extensionPoints.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
}
