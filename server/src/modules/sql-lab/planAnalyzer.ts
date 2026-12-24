export interface RawExplainPlanNode {
  'Node Type': string;
  'Parallel Aware'?: boolean;
  'Join Type'?: string;
  'Relation Name'?: string;
  Schema?: string;
  Alias?: string;
  'Index Name'?: string;
  'Scan Direction'?: string;
  'Startup Cost'?: number;
  'Total Cost'?: number;
  'Plan Rows'?: number;
  'Plan Width'?: number;
  'Actual Startup Time'?: number;
  'Actual Total Time'?: number;
  'Actual Rows'?: number;
  'Actual Loops'?: number;
  Filter?: string;
  'Index Cond'?: string;
  'Hash Cond'?: string;
  'Recheck Cond'?: string;
  'Merge Cond'?: string;
  'Sort Key'?: string[];
  'Sort Method'?: string;
  'Sort Space Used'?: number;
  'Sort Space Type'?: string;
  'Rows Removed by Filter'?: number;
  'Rows Removed by Index Recheck'?: number;
  'Heap Fetches'?: number;
  'Shared Hit Blocks'?: number;
  'Shared Read Blocks'?: number;
  'Shared Dirtied Blocks'?: number;
  'Shared Written Blocks'?: number;
  'Temp Read Blocks'?: number;
  'Temp Written Blocks'?: number;
  'Subplan Name'?: string;
  Plans?: RawExplainPlanNode[];
}

export interface RawExplainEnvelope {
  Plan: RawExplainPlanNode;
  'Planning Time'?: number;
  'Execution Time'?: number;
}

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

function round(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function formatNumber(val: number): string {
  return Math.round(val).toLocaleString('en-US');
}

function computeEstimation(planRows: number, actualRows: number): {
  ratio: number;
  direction: 'accurate' | 'under' | 'over';
  warning: boolean;
} {
  if (planRows === 0 && actualRows === 0) {
    return { ratio: 1, direction: 'accurate', warning: false };
  }

  const safePlan = Math.max(planRows, 1);
  const safeActual = Math.max(actualRows, 1);

  if (safeActual >= safePlan) {
    const ratio = round(safeActual / safePlan, 1);
    return {
      ratio,
      direction: ratio > 1.5 ? 'under' : 'accurate',
      warning: ratio > 10,
    };
  }

  const ratio = round(safePlan / safeActual, 1);
  return {
    ratio,
    direction: ratio > 1.5 ? 'over' : 'accurate',
    warning: ratio > 10,
  };
}

function transformNode(
  raw: RawExplainPlanNode,
  pathId: string,
  rootTotalTimeMs: number
): AnalyzedPlanNode {
  const actualLoops = raw['Actual Loops'] ?? 1;
  const actualRows = raw['Actual Rows'] ?? 0;
  const planRows = raw['Plan Rows'] ?? 0;
  const actualTotalTimeMs = round((raw['Actual Total Time'] ?? 0) * actualLoops, 3);

  const rawChildren = raw.Plans ?? [];
  const children = rawChildren.map((child, idx) =>
    transformNode(child, `${pathId}-${idx}`, rootTotalTimeMs)
  );

  // Subtract immediate children total times (excluding InitPlans/SubPlans that may execute outside loop scaling if needed)
  const childrenTimeSum = children.reduce(
    (sum, child) => sum + child.actualTotalTimeMs,
    0
  );
  const exclusiveTimeMs = round(Math.max(0, actualTotalTimeMs - childrenTimeSum), 3);

  const denominator = rootTotalTimeMs > 0 ? rootTotalTimeMs : 1;
  const percentOfTotal = round(
    Math.min(100, (exclusiveTimeMs / denominator) * 100),
    1
  );
  const inclusivePercentOfTotal = round(
    Math.min(100, (actualTotalTimeMs / denominator) * 100),
    1
  );

  const est = computeEstimation(planRows, actualRows);

  return {
    id: pathId,
    nodeType: raw['Node Type'],
    relationName: raw['Relation Name'],
    schema: raw.Schema,
    indexName: raw['Index Name'],
    alias: raw.Alias,
    joinType: raw['Join Type'],
    subplanName: raw['Subplan Name'],
    filter: raw.Filter,
    indexCond: raw['Index Cond'],
    hashCond: raw['Hash Cond'],
    sortKey: raw['Sort Key'],
    sortMethod: raw['Sort Method'],
    sortSpaceType: raw['Sort Space Type'],
    sortSpaceUsedKb: raw['Sort Space Used'],
    startupCost: round(raw['Startup Cost'] ?? 0, 2),
    totalCost: round(raw['Total Cost'] ?? 0, 2),
    planRows,
    actualRows,
    actualLoops,
    actualRowsTotal: Math.round(actualRows * actualLoops),
    rowsRemovedByFilter: Math.round((raw['Rows Removed by Filter'] ?? 0) * actualLoops),
    heapFetches: raw['Heap Fetches'],
    actualTotalTimeMs,
    exclusiveTimeMs,
    percentOfTotal,
    inclusivePercentOfTotal,
    sharedHitBlocks: raw['Shared Hit Blocks'] ?? 0,
    sharedReadBlocks: raw['Shared Read Blocks'] ?? 0,
    tempReadBlocks: raw['Temp Read Blocks'] ?? 0,
    tempWrittenBlocks: raw['Temp Written Blocks'] ?? 0,
    estimationRatio: est.ratio,
    estimationDirection: est.direction,
    estimationWarning: est.warning,
    children,
  };
}

function countNodes(node: AnalyzedPlanNode): number {
  return 1 + node.children.reduce((acc, child) => acc + countNodes(child), 0);
}

function collectInsights(
  root: AnalyzedPlanNode,
  totalSharedHit: number,
  totalSharedRead: number
): PlanInsight[] {
  const insights: PlanInsight[] = [];
  const seenKeys = new Set<string>();

  const pushUnique = (key: string, insight: PlanInsight) => {
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      insights.push(insight);
    }
  };

  const walk = (node: AnalyzedPlanNode) => {
    const tableLabel = node.relationName || node.alias || 'table';

    // 1. Sequential scan bottleneck detection
    if (node.nodeType === 'Seq Scan') {
      const scannedRows = node.actualRowsTotal + node.rowsRemovedByFilter;
      if (scannedRows >= 1000 && node.rowsRemovedByFilter > 0) {
        const filteredPct = round((node.rowsRemovedByFilter / scannedRows) * 100, 1);
        if (filteredPct >= 50) {
          pushUnique(`seq-filter-${node.id}`, {
            severity: 'warning',
            title: `High-waste sequential scan on ${tableLabel}`,
            detail: `Sequential scan read ${formatNumber(scannedRows)} rows in ${tableLabel} and filtered out ${filteredPct}% (${formatNumber(node.rowsRemovedByFilter)} rows discarded). Consider a selective or partial index.`,
            nodeId: node.id,
            nodeType: node.nodeType,
          });
        }
      } else if (scannedRows >= 10_000) {
        pushUnique(`seq-full-${node.id}`, {
          severity: 'warning',
          title: `Full sequential scan on ${tableLabel}`,
          detail: `Scanned ${formatNumber(scannedRows)} rows sequentially in ${tableLabel} (${node.percentOfTotal}% exclusive runtime).`,
          nodeId: node.id,
          nodeType: node.nodeType,
        });
      }
    }

    // 2. Index-Only Scan achievement
    if (node.nodeType === 'Index Only Scan') {
      const fetches = node.heapFetches ?? 0;
      const idxLabel = node.indexName || tableLabel;
      pushUnique(`idx-only-${node.id}`, {
        severity: 'success',
        title: `Index-only scan achieved on ${idxLabel}`,
        detail:
          fetches === 0
            ? `Index-only scan on ${idxLabel} returned ${formatNumber(node.actualRowsTotal)} rows with 0 heap fetches.`
            : `Index-only scan on ${idxLabel} returned ${formatNumber(node.actualRowsTotal)} rows with ${formatNumber(fetches)} heap fetches.`,
        nodeId: node.id,
        nodeType: node.nodeType,
      });
    }

    // 3. Selective Index Scan / Bitmap Index Scan
    if (
      (node.nodeType === 'Index Scan' || node.nodeType === 'Bitmap Index Scan') &&
      node.indexName
    ) {
      pushUnique(`idx-used-${node.indexName}`, {
        severity: 'success',
        title: `Index used: ${node.indexName}`,
        detail: `${node.nodeType} via ${node.indexName} produced ${formatNumber(node.actualRowsTotal)} rows in ${round(node.actualTotalTimeMs, 2)} ms.`,
        nodeId: node.id,
        nodeType: node.nodeType,
      });
    }

    // 4. Sort bottlenecks (external disk sort or expensive memory sort)
    if (node.nodeType === 'Sort') {
      const sortKeys = node.sortKey?.join(', ') || 'expression';
      if (node.sortSpaceType === 'Disk') {
        pushUnique(`sort-disk-${node.id}`, {
          severity: 'warning',
          title: `External disk sort on ${sortKeys}`,
          detail: `Sort spilled ${formatNumber(node.sortSpaceUsedKb ?? 0)} kB to disk using ${node.sortMethod || 'external merge'}. An index matching the ORDER BY key can eliminate this sort.`,
          nodeId: node.id,
          nodeType: node.nodeType,
        });
      } else if (node.percentOfTotal >= 15 || node.actualRowsTotal >= 10_000) {
        pushUnique(`sort-mem-${node.id}`, {
          severity: 'warning',
          title: `In-memory sort on ${sortKeys}`,
          detail: `Sorted ${formatNumber(node.actualRowsTotal)} rows in memory (${node.sortMethod || 'sort'}, ${formatNumber(node.sortSpaceUsedKb ?? 0)} kB), taking ${node.percentOfTotal}% of runtime.`,
          nodeId: node.id,
          nodeType: node.nodeType,
        });
      }
    }

    // 5. High-loop Nested Loop warning
    if (node.nodeType === 'Nested Loop' && node.children.length >= 2) {
      const innerChild = node.children[1];
      if (innerChild.actualLoops >= 500 && innerChild.nodeType === 'Seq Scan') {
        pushUnique(`nl-seq-${node.id}`, {
          severity: 'warning',
          title: `Nested Loop with repeated sequential scan`,
          detail: `Inner ${innerChild.nodeType} on ${innerChild.relationName || 'table'} ran ${formatNumber(innerChild.actualLoops)} times. Add a join key index or rewrite as a CTE/window function.`,
          nodeId: node.id,
          nodeType: node.nodeType,
        });
      }
    }

    // 6. Row estimation accuracy warnings (>10x off with meaningful cardinality)
    if (
      node.estimationWarning &&
      Math.max(node.planRows, node.actualRows) >= 100
    ) {
      const dirWord =
        node.estimationDirection === 'under' ? 'underestimated' : 'overestimated';
      pushUnique(`est-${node.id}`, {
        severity: 'warning',
        title: `Row estimate off by ${node.estimationRatio}x on ${node.nodeType}`,
        detail: `Planner ${dirWord} rows on ${node.nodeType}${node.relationName ? ` (${node.relationName})` : ''}: estimated ${formatNumber(node.planRows)} vs actual ${formatNumber(node.actualRows)} rows per loop.`,
        nodeId: node.id,
        nodeType: node.nodeType,
      });
    }

    for (const child of node.children) {
      walk(child);
    }
  };

  walk(root);

  // 7. Buffer cache health observation
  const totalBlocks = totalSharedHit + totalSharedRead;
  if (totalBlocks > 0 && totalSharedRead > 25) {
    const hitPct = round((totalSharedHit / totalBlocks) * 100, 1);
    if (hitPct < 90) {
      pushUnique('buffer-disk-reads', {
        severity: 'info',
        title: `Cold buffer disk reads detected`,
        detail: `${formatNumber(totalSharedRead)} shared blocks were read from disk (${hitPct}% buffer cache hit rate). Running multiple iterations exposes warm vs cold cache timing.`,
      });
    }
  }

  return insights;
}

export function analyzeExplainJson(
  explainOutput: RawExplainEnvelope[] | RawExplainEnvelope
): AnalyzedPlan {
  const envelope = Array.isArray(explainOutput) ? explainOutput[0] : explainOutput;
  if (!envelope || !envelope.Plan) {
    throw new Error('Invalid PostgreSQL EXPLAIN JSON payload.');
  }

  const planningTimeMs = round(envelope['Planning Time'] ?? 0, 3);
  const rawRootTime =
    (envelope.Plan['Actual Total Time'] ?? 0) * (envelope.Plan['Actual Loops'] ?? 1);
  const executionTimeMs = round(envelope['Execution Time'] ?? rawRootTime, 3);

  const rootTotalForPct = Math.max(executionTimeMs, rawRootTime, 0.001);
  const root = transformNode(envelope.Plan, 'n-0', rootTotalForPct);

  const totalSharedHitBlocks = root.sharedHitBlocks;
  const totalSharedReadBlocks = root.sharedReadBlocks;
  const totalBlocks = totalSharedHitBlocks + totalSharedReadBlocks;
  const cacheHitRatio =
    totalBlocks > 0 ? round((totalSharedHitBlocks / totalBlocks) * 100, 1) : 100;

  const insights = collectInsights(root, totalSharedHitBlocks, totalSharedReadBlocks);

  return {
    planningTimeMs,
    executionTimeMs,
    totalSharedHitBlocks,
    totalSharedReadBlocks,
    cacheHitRatio,
    actualRows: root.actualRowsTotal,
    nodeCount: countNodes(root),
    root,
    insights,
  };
}
