/**
 * Client-side re-export of the canonical pure TypeScript PostgreSQL EXPLAIN
 * analyzer. Keeping a single source of truth guarantees identical exclusive/inclusive
 * timing math, buffer math, >10x row-estimation flags, and bottleneck insights
 * between the live SQL Performance Lab and 100% local Plan Diff Mode.
 */
export {
  analyzeExplainJson,
  type AnalyzedPlan,
  type AnalyzedPlanNode,
  type PlanInsight,
  type RawExplainEnvelope,
  type RawExplainPlanNode,
} from '../../../../server/src/modules/sql-lab/planAnalyzer';
