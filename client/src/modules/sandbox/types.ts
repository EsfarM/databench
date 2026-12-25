import type {
  BenchmarkResponse,
  PlannerSettings,
} from '../../types/databench';

export interface SandboxColumn {
  name: string;
  dataType: string;
  udtName: string;
  formattedType: string;
  nullable: boolean;
  defaultValue: string | null;
  isIdentity: boolean;
  identityGeneration: 'ALWAYS' | 'BY DEFAULT' | null;
  isGenerated: boolean;
  isPrimaryKey: boolean;
  isUnique: boolean;
  maxLength: number | null;
  numericPrecision: number | null;
  numericScale: number | null;
  enumValues: string[] | null;
}

export interface SandboxForeignKey {
  constraintName: string;
  columnName: string;
  referencedSchema: string;
  referencedTable: string;
  referencedColumn: string;
}

export interface SandboxForeignKeyGroup {
  constraintName: string;
  columns: string[];
  referencedSchema: string;
  referencedTable: string;
  referencedColumns: string[];
}

export interface SandboxCheckConstraint {
  name: string;
  definition: string;
}

export interface SandboxIndex {
  schema: string;
  tableName: string;
  indexName: string;
  definition: string;
  isPrimary: boolean;
  isUnique: boolean;
  isConstraintBacked: boolean;
  constraintName: string | null;
  sizeBytes: number;
  sizePretty: string;
}

export interface SandboxTable {
  schema: string;
  name: string;
  qualifiedName: string;
  rowCount: number;
  totalSizeBytes: number;
  totalSizePretty: string;
  tableSizePretty: string;
  indexSizePretty: string;
  columns: SandboxColumn[];
  primaryKeyColumns: string[];
  foreignKeys: SandboxForeignKey[];
  foreignKeyGroups?: SandboxForeignKeyGroup[];
  uniqueColumnGroups: string[][];
  checkConstraints: SandboxCheckConstraint[];
  indexes: SandboxIndex[];
}

export interface SandboxSchemaSnapshot {
  tables: SandboxTable[];
  indexes: SandboxIndex[];
  postgresVersion: string;
  appliedAt: string;
}

export type DistributionMode = 'uniform' | 'skewed';
export type NullRatio = 0 | 0.1 | 0.3;

export interface SynthesizeOptions {
  rowCounts: Record<string, number>;
  distribution: DistributionMode;
  nullRatio: NullRatio;
}

export interface TableSynthPlan {
  qualifiedName: string;
  schema: string;
  name: string;
  rowCount: number;
  insertSql: string;
  postInsertSql: string[];
  analyzeSql: string;
  warnings: string[];
}

export interface SynthesizeExecutionPlan {
  orderedTables: string[];
  truncateSql: string;
  tablePlans: TableSynthPlan[];
  totalTargetRows: number;
  warnings: string[];
}

export interface TableSynthStats {
  qualifiedName: string;
  rowCount: number;
  durationMs: number;
  totalSizeBytes: number;
  totalSizePretty: string;
}

export interface SynthesizeResult {
  tables: TableSynthStats[];
  totalRows: number;
  totalDurationMs: number;
  schema: SandboxSchemaSnapshot;
}

export interface SandboxBenchmarkRequest {
  mode: 'ab' | 'single';
  queryA: string;
  queryB?: string;
  iterations: 1 | 3;
  plannerSettings: PlannerSettings;
}

export type SandboxEngineStatus =
  | 'loading'
  | 'ready'
  | 'busy'
  | 'restarting'
  | 'error';

export interface WorkerRequestMap {
  init: undefined;
  applySchema: { ddl: string };
  introspect: undefined;
  synthesize: { plan: SynthesizeExecutionPlan };
  execIndexDdl: { sql: string };
  dropIndex: { schema: string; indexName: string };
  runAnalyze: undefined;
  benchmark: SandboxBenchmarkRequest;
}

export interface WorkerResponseMap {
  init: { postgresVersion: string };
  applySchema: { schema: SandboxSchemaSnapshot; durationMs: number };
  introspect: { schema: SandboxSchemaSnapshot };
  synthesize: SynthesizeResult;
  execIndexDdl: { schema: SandboxSchemaSnapshot; durationMs: number };
  dropIndex: { schema: SandboxSchemaSnapshot };
  runAnalyze: { schema: SandboxSchemaSnapshot; durationMs: number };
  benchmark: BenchmarkResponse;
}

export type WorkerAction = keyof WorkerRequestMap;

export interface WorkerRpcRequest<K extends WorkerAction = WorkerAction> {
  id: number;
  action: K;
  payload: WorkerRequestMap[K];
}

export interface WorkerRpcResponse<K extends WorkerAction = WorkerAction> {
  id: number;
  ok: boolean;
  result?: WorkerResponseMap[K];
  error?: string;
}
