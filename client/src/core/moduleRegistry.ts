import {
  Database,
  FlaskConical,
  Gauge,
  GitBranch,
  GitCompareArrows,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';

export interface WorkbenchModuleDefinition {
  id: string;
  name: string;
  shortName: string;
  route: string;
  icon: LucideIcon;
  status: 'active' | 'planned';
  badge?: string;
  description: string;
}

/**
 * Central module registry for DataBench.
 * Adding future workbench modules (such as ETL Pipeline Lab or Data Quality Monitor)
 * only requires registering the module here and mounting its route inside client/src/modules/.
 */
export const WORKBENCH_MODULES: readonly WorkbenchModuleDefinition[] = [
  {
    id: 'sql-lab',
    name: 'SQL Performance Lab',
    shortName: 'SQL Lab',
    route: '/sql-lab',
    icon: Gauge,
    status: 'active',
    description:
      'Live A/B PostgreSQL query benchmarking, EXPLAIN plan diffing, and allowlisted index tuning.',
  },
  {
    id: 'plan-diff',
    name: 'Plan Diff',
    shortName: 'Plan Diff',
    route: '/plan-diff',
    icon: GitCompareArrows,
    status: 'active',
    badge: 'Local',
    description:
      'Zero-trust, 100% browser-local PostgreSQL EXPLAIN JSON comparison and GitHub PR Markdown exporter.',
  },
  {
    id: 'sandbox',
    name: 'Schema Sandbox',
    shortName: 'Sandbox',
    route: '/sandbox',
    icon: FlaskConical,
    status: 'active',
    badge: 'WASM',
    description:
      'Clone the shape, not the data. Paste DDL, synthesize skewed rows, tune custom indexes, and run A/B EXPLAIN benchmarks in-browser.',
  },
  {
    id: 'warehouse',
    name: 'Warehouse Explorer',
    shortName: 'Warehouse',
    route: '/warehouse',
    icon: Database,
    status: 'active',
    description:
      'Inspect shared warehouse tables, row counts, disk footprints, columns, indexes, and 20-row previews.',
  },
  {
    id: 'etl-lab',
    name: 'ETL Pipeline Lab',
    shortName: 'ETL Lab',
    route: '/roadmap/etl-lab',
    icon: GitBranch,
    status: 'planned',
    badge: 'Planned',
    description:
      'Incremental ingestion, batch vs. streaming transforms, and DAG execution over the shared warehouse schema.',
  },
  {
    id: 'quality',
    name: 'Data Quality Monitor',
    shortName: 'Quality',
    route: '/roadmap/quality',
    icon: ShieldCheck,
    status: 'planned',
    badge: 'Planned',
    description:
      'Automated freshness checks, null-ratio drift alerts, and schema contract validation on warehouse tables.',
  },
];
