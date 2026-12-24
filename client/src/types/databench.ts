export interface DatabaseStatus {
  connected: boolean;
  postgresVersion: string;
  databaseName: string;
  databaseSizeBytes: number;
  databaseSizePretty: string;
  totalWarehouseRows: number;
}

export interface HealthResponse {
  status: string;
  service: string;
  uptimeSeconds: number;
  modules: { id: string; basePath: string }[];
  database: DatabaseStatus;
}

export interface SqlChallenge {
  id: string;
  title: string;
  category: string;
  difficulty: 'Beginner' | 'Intermediate' | 'Advanced';
  targetSpeedup: string;
  scenario: string;
  hint: string;
  recommendedIndexes: string[];
  queryA: string;
  queryB: string;
}

export type IndexKind = 'btree' | 'composite' | 'partial' | 'covering' | 'expression';

export interface CuratedIndexStatus {
  id: string;
  name: string;
  table: string;
  kind: IndexKind;
  columns: string;
  description: string;
  ddl: string;
  recommendedForChallenges: string[];
  enabled: boolean;
  sizeBytes: number;
  sizePretty: string;
  lastBuildTimeMs: number | null;
}

export interface PlannerSettings {
  enable_seqscan: boolean;
  enable_indexscan: boolean;
  enable_bitmapscan: boolean;
  enable_hashjoin: boolean;
  enable_mergejoin: boolean;
  enable_nestloop: boolean;
}

export const DEFAULT_PLANNER_SETTINGS: PlannerSettings = {
  enable_seqscan: true,
  enable_indexscan: true,
  enable_bitmapscan: true,
  enable_hashjoin: true,
  enable_mergejoin: true,
  enable_nestloop: true,
};

export interface AnalyzedPlanNode {
  id: string;
  nodeType: string;
  relationName?: string;
  schema?: string;
  indexName?: string;
  alias?: string;
  joinType?: string;
  subplanName?: string;
  filter?: string;
  indexCond?: string;
  hashCond?: string;
  sortKey?: string[];
  sortMethod?: string;
  sortSpaceType?: string;
  sortSpaceUsedKb?: number;
  startupCost: number;
  totalCost: number;
  planRows: number;
  actualRows: number;
  actualLoops: number;
  actualRowsTotal: number;
  rowsRemovedByFilter: number;
  heapFetches?: number;
  actualTotalTimeMs: number;
  exclusiveTimeMs: number;
  percentOfTotal: number;
  inclusivePercentOfTotal: number;
  sharedHitBlocks: number;
  sharedReadBlocks: number;
  tempReadBlocks: number;
  tempWrittenBlocks: number;
  estimationRatio: number;
  estimationDirection: 'accurate' | 'under' | 'over';
  estimationWarning: boolean;
  children: AnalyzedPlanNode[];
}

export interface PlanInsight {
  severity: 'warning' | 'info' | 'success';
  title: string;
  detail: string;
  nodeId?: string;
  nodeType?: string;
}

export interface AnalyzedPlan {
  planningTimeMs: number;
  executionTimeMs: number;
  totalSharedHitBlocks: number;
  totalSharedReadBlocks: number;
  cacheHitRatio: number;
  actualRows: number;
  nodeCount: number;
  root: AnalyzedPlanNode;
  insights: PlanInsight[];
}

export interface IterationTiming {
  iteration: number;
  executionTimeMs: number;
  planningTimeMs: number;
  sharedHitBlocks: number;
  sharedReadBlocks: number;
}

export interface QueryBenchmarkMetrics {
  normalizedSql: string;
  iterations: IterationTiming[];
  medianExecutionMs: number;
  minExecutionMs: number;
  maxExecutionMs: number;
  medianPlanningMs: number;
  totalSharedHitBlocks: number;
  totalSharedReadBlocks: number;
  cacheHitRatio: number;
  actualRows: number;
  plan: AnalyzedPlan;
  columns: string[];
  sampleRows: Record<string, unknown>[];
  fingerprint: string;
  fingerprintTruncated: boolean;
}

export interface EquivalenceResult {
  matches: boolean;
  rowCountA: number;
  rowCountB: number;
  fingerprintA: string;
  fingerprintB: string;
  truncated: boolean;
  reason: string;
}

export interface BenchmarkComparison {
  speedupFactor: number;
  percentChange: number;
  timeDeltaMs: number;
  bufferDeltaBlocks: number;
  bufferReductionPct: number;
  winner: 'B' | 'A' | 'tie';
}

export interface BenchmarkResponse {
  mode: 'ab' | 'single';
  iterations: 1 | 3 | 5;
  plannerSettings: PlannerSettings;
  activeIndexes: string[];
  executedAt: string;
  queryA: QueryBenchmarkMetrics;
  queryB: QueryBenchmarkMetrics | null;
  comparison: BenchmarkComparison | null;
  equivalence: EquivalenceResult | null;
}

export interface SavedBenchmarkSummary {
  id: string;
  title: string;
  challengeId: string | null;
  mode: 'ab' | 'single';
  iterations: number;
  activeIndexes: string[];
  medianAMs: number;
  medianBMs: number | null;
  speedupFactor: number | null;
  percentChange: number | null;
  equivalenceMatches: boolean | null;
  createdAt: string;
}

export interface SavedBenchmarkRecord {
  id: string;
  title: string;
  challengeId: string | null;
  mode: 'ab' | 'single';
  iterations: 1 | 3 | 5;
  queryA: string;
  queryB: string | null;
  activeIndexes: string[];
  plannerSettings: PlannerSettings;
  result: BenchmarkResponse;
  createdAt: string;
}

export interface WarehouseColumnInfo {
  name: string;
  dataType: string;
  nullable: boolean;
  isPrimaryKey: boolean;
  defaultValue: string | null;
}

export interface WarehouseIndexInfo {
  name: string;
  definition: string;
  isPrimary: boolean;
  sizeBytes: number;
  sizePretty: string;
}

export interface WarehouseTableInfo {
  schema: string;
  name: string;
  rowCount: number;
  totalSizeBytes: number;
  totalSizePretty: string;
  tableSizePretty: string;
  indexSizePretty: string;
  columns: WarehouseColumnInfo[];
  indexes: WarehouseIndexInfo[];
}

export interface WarehousePreviewResponse {
  table: string;
  columns: string[];
  rows: Record<string, unknown>[];
}
