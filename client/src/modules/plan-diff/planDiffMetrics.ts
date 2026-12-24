import type { AnalyzedPlan, AnalyzedPlanNode, PlanInsight } from './planAnalyzer';

export interface PlanTransition {
  kind: 'improved' | 'regressed' | 'changed';
  label: string;
  detail: string;
}

export interface PlanDiffSummary {
  executionTimeAMs: number;
  executionTimeBMs: number;
  executionDeltaMs: number;
  executionPercentChange: number;
  speedupFactor: number;
  winner: 'B' | 'A' | 'tie';

  planningTimeAMs: number;
  planningTimeBMs: number;
  planningDeltaMs: number;
  planningPercentChange: number;

  sharedHitA: number;
  sharedHitB: number;
  sharedHitDelta: number;
  sharedReadA: number;
  sharedReadB: number;
  sharedReadDelta: number;

  totalBuffersA: number;
  totalBuffersB: number;
  totalBuffersDelta: number;
  totalBuffersPercentChange: number;

  cacheHitRatioA: number;
  cacheHitRatioB: number;

  primarySummaryA: string;
  primarySummaryB: string;
  primaryScanJoinChange: string;
  transitions: PlanTransition[];

  resolvedWarnings: PlanInsight[];
  newSuccesses: PlanInsight[];
  remainingWarnings: PlanInsight[];
}

interface PlanCharacteristics {
  scans: {
    relation: string;
    nodeType: string;
    indexName?: string;
    heapFetches?: number;
  }[];
  joins: string[];
  diskSorts: {
    sortMethod: string;
    sortSpaceUsedKb: number;
    sortKey: string;
  }[];
  tempBlocksWritten: number;
  estimationWarningsCount: number;
  maxEstimationRatio: number;
}

function round(val: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

function pctChange(baseline: number, optimized: number): number {
  if (baseline === 0) {
    if (optimized === 0) return 0;
    return 100;
  }
  return round(((optimized - baseline) / baseline) * 100, 1);
}

const SCAN_NODE_TYPES = new Set([
  'Seq Scan',
  'Index Scan',
  'Index Only Scan',
  'Bitmap Heap Scan',
  'Bitmap Index Scan',
  'TID Scan',
]);

const JOIN_NODE_TYPES = new Set(['Nested Loop', 'Hash Join', 'Merge Join']);

function scanRank(nodeType: string): number {
  switch (nodeType) {
    case 'Index Only Scan':
      return 4;
    case 'Index Scan':
      return 3;
    case 'Bitmap Index Scan':
    case 'Bitmap Heap Scan':
      return 2;
    case 'Seq Scan':
      return 1;
    default:
      return 0;
  }
}

function extractCharacteristics(root: AnalyzedPlanNode): PlanCharacteristics {
  const scans: PlanCharacteristics['scans'] = [];
  const joins: string[] = [];
  const diskSorts: PlanCharacteristics['diskSorts'] = [];
  let tempBlocksWritten = 0;
  let estimationWarningsCount = 0;
  let maxEstimationRatio = 1;

  const walk = (node: AnalyzedPlanNode) => {
    if (SCAN_NODE_TYPES.has(node.nodeType)) {
      const relation = node.relationName || node.alias || 'table';
      scans.push({
        relation,
        nodeType: node.nodeType,
        indexName: node.indexName,
        heapFetches: node.heapFetches,
      });
    }

    if (JOIN_NODE_TYPES.has(node.nodeType)) {
      joins.push(node.nodeType);
    }

    if (node.nodeType === 'Sort' && node.sortSpaceType === 'Disk') {
      diskSorts.push({
        sortMethod: node.sortMethod || 'external merge',
        sortSpaceUsedKb: node.sortSpaceUsedKb ?? 0,
        sortKey: node.sortKey?.join(', ') || 'sort key',
      });
    }

    tempBlocksWritten += node.tempWrittenBlocks;

    if (node.estimationWarning && Math.max(node.planRows, node.actualRows) >= 100) {
      estimationWarningsCount += 1;
      if (node.estimationRatio > maxEstimationRatio) {
        maxEstimationRatio = node.estimationRatio;
      }
    }

    for (const child of node.children) {
      walk(child);
    }
  };

  walk(root);

  return {
    scans,
    joins,
    diskSorts,
    tempBlocksWritten,
    estimationWarningsCount,
    maxEstimationRatio,
  };
}

function summarizePlanSignature(
  plan: AnalyzedPlan,
  chars: PlanCharacteristics
): string {
  const parts: string[] = [];

  if (chars.joins.length > 0) {
    parts.push(chars.joins[0]);
  }

  // Pick the most prominent scan (prefer Seq Scan if present, otherwise first scan)
  const seqScan = chars.scans.find((s) => s.nodeType === 'Seq Scan');
  const indexOnly = chars.scans.find((s) => s.nodeType === 'Index Only Scan');
  const primaryScan = indexOnly ?? seqScan ?? chars.scans[0];

  if (primaryScan) {
    const scanText =
      primaryScan.nodeType === 'Index Only Scan' && primaryScan.heapFetches === 0
        ? 'Index Only Scan (0 heap fetches)'
        : primaryScan.nodeType;
    if (!parts.includes(scanText)) {
      parts.push(scanText);
    }
  }

  if (chars.diskSorts.length > 0) {
    parts.push('External Disk Sort');
  }

  if (parts.length === 0) {
    parts.push(plan.root.nodeType);
  }

  return parts.join(' + ');
}

function computeTransitions(
  charsA: PlanCharacteristics,
  charsB: PlanCharacteristics
): { transitions: PlanTransition[]; headlineChange: string } {
  const transitions: PlanTransition[] = [];
  const headlineParts: string[] = [];

  // 1. Disk sort spill transitions
  if (charsA.diskSorts.length > 0 && charsB.diskSorts.length === 0) {
    const first = charsA.diskSorts[0];
    transitions.push({
      kind: 'improved',
      label: 'Disk sort eliminated',
      detail: `Sort Method: ${first.sortMethod} (Disk, ${first.sortSpaceUsedKb.toLocaleString('en-US')} kB) removed in optimized plan.`,
    });
    headlineParts.push('Disk Sort eliminated');
  } else if (charsA.diskSorts.length === 0 && charsB.diskSorts.length > 0) {
    const first = charsB.diskSorts[0];
    transitions.push({
      kind: 'regressed',
      label: 'Disk sort introduced',
      detail: `Optimized plan spilled ${first.sortSpaceUsedKb.toLocaleString('en-US')} kB to disk via ${first.sortMethod}.`,
    });
    headlineParts.push('Disk Sort introduced');
  }

  // 2. Scan method transitions by relation
  const bestScanByRel = (scans: PlanCharacteristics['scans']) => {
    const map = new Map<string, PlanCharacteristics['scans'][number]>();
    for (const s of scans) {
      const existing = map.get(s.relation);
      if (!existing || scanRank(s.nodeType) > scanRank(existing.nodeType)) {
        map.set(s.relation, s);
      }
    }
    return map;
  };

  const scansA = bestScanByRel(charsA.scans);
  const scansB = bestScanByRel(charsB.scans);

  for (const [relation, scanA] of scansA.entries()) {
    const scanB = scansB.get(relation);
    if (!scanB || scanA.nodeType === scanB.nodeType) continue;

    const rankA = scanRank(scanA.nodeType);
    const rankB = scanRank(scanB.nodeType);
    const kind: PlanTransition['kind'] =
      rankB > rankA ? 'improved' : rankB < rankA ? 'regressed' : 'changed';

    const label = `${scanA.nodeType} -> ${scanB.nodeType}`;
    const idxNote = scanB.indexName ? ` via ${scanB.indexName}` : '';
    const heapNote =
      scanB.nodeType === 'Index Only Scan' && scanB.heapFetches === 0
        ? ' (0 heap fetches)'
        : '';

    transitions.push({
      kind,
      label,
      detail: `On ${relation}: ${scanA.nodeType} replaced by ${scanB.nodeType}${idxNote}${heapNote}.`,
    });
    headlineParts.push(label);
  }

  // 3. Join strategy transitions
  const joinA = charsA.joins[0];
  const joinB = charsB.joins[0];
  if (joinA && joinB && joinA !== joinB) {
    const label = `${joinA} -> ${joinB}`;
    transitions.push({
      kind: joinA === 'Nested Loop' ? 'improved' : 'changed',
      label,
      detail: `Join strategy changed from ${joinA} to ${joinB}.`,
    });
    headlineParts.push(label);
  }

  // 4. Row estimation accuracy transitions (>10x warnings)
  if (charsA.estimationWarningsCount > 0 && charsB.estimationWarningsCount === 0) {
    transitions.push({
      kind: 'improved',
      label: 'Row estimate misprediction resolved',
      detail: `Eliminated ${charsA.estimationWarningsCount} planner >10x estimate warning(s) (previously up to ${charsA.maxEstimationRatio}x off).`,
    });
  } else if (charsA.estimationWarningsCount === 0 && charsB.estimationWarningsCount > 0) {
    transitions.push({
      kind: 'regressed',
      label: 'Row estimate misprediction introduced',
      detail: `Optimized plan has ${charsB.estimationWarningsCount} planner >10x estimate warning(s) (up to ${charsB.maxEstimationRatio}x off).`,
    });
  }

  const headlineChange =
    headlineParts.length > 0 ? headlineParts.join(', ') : 'Same scan/join shape';

  return { transitions, headlineChange };
}

function insightSignature(insight: PlanInsight): string {
  // Normalize title so identical findings match even if nodeId shifted
  return `${insight.severity}:${insight.title.toLowerCase()}`;
}

export function computePlanDiffSummary(
  planA: AnalyzedPlan,
  planB: AnalyzedPlan
): PlanDiffSummary {
  const executionTimeAMs = round(planA.executionTimeMs, 3);
  const executionTimeBMs = round(planB.executionTimeMs, 3);
  const executionDeltaMs = round(executionTimeBMs - executionTimeAMs, 3);
  const executionPercentChange = pctChange(executionTimeAMs, executionTimeBMs);

  let speedupFactor = 1;
  if (executionTimeAMs > 0 && executionTimeBMs > 0) {
    speedupFactor = round(executionTimeAMs / executionTimeBMs, 2);
  } else if (executionTimeAMs > 0 && executionTimeBMs === 0) {
    speedupFactor = round(executionTimeAMs / 0.01, 2);
  }

  let winner: 'B' | 'A' | 'tie' = 'tie';
  if (Math.abs(executionPercentChange) >= 2 && Math.abs(executionDeltaMs) >= 0.05) {
    winner = executionTimeBMs < executionTimeAMs ? 'B' : 'A';
  }

  const planningTimeAMs = round(planA.planningTimeMs, 3);
  const planningTimeBMs = round(planB.planningTimeMs, 3);
  const planningDeltaMs = round(planningTimeBMs - planningTimeAMs, 3);
  const planningPercentChange = pctChange(planningTimeAMs, planningTimeBMs);

  const sharedHitA = planA.totalSharedHitBlocks;
  const sharedHitB = planB.totalSharedHitBlocks;
  const sharedHitDelta = sharedHitB - sharedHitA;

  const sharedReadA = planA.totalSharedReadBlocks;
  const sharedReadB = planB.totalSharedReadBlocks;
  const sharedReadDelta = sharedReadB - sharedReadA;

  const totalBuffersA = sharedHitA + sharedReadA;
  const totalBuffersB = sharedHitB + sharedReadB;
  const totalBuffersDelta = totalBuffersB - totalBuffersA;
  const totalBuffersPercentChange = pctChange(totalBuffersA, totalBuffersB);

  const charsA = extractCharacteristics(planA.root);
  const charsB = extractCharacteristics(planB.root);

  const primarySummaryA = summarizePlanSignature(planA, charsA);
  const primarySummaryB = summarizePlanSignature(planB, charsB);
  const { transitions, headlineChange } = computeTransitions(charsA, charsB);

  const sigsA = new Set(planA.insights.map(insightSignature));
  const sigsB = new Set(planB.insights.map(insightSignature));

  const resolvedWarnings = planA.insights.filter(
    (ins) => ins.severity === 'warning' && !sigsB.has(insightSignature(ins))
  );
  const remainingWarnings = planB.insights.filter(
    (ins) => ins.severity === 'warning'
  );
  const newSuccesses = planB.insights.filter(
    (ins) => ins.severity === 'success' && !sigsA.has(insightSignature(ins))
  );

  return {
    executionTimeAMs,
    executionTimeBMs,
    executionDeltaMs,
    executionPercentChange,
    speedupFactor,
    winner,
    planningTimeAMs,
    planningTimeBMs,
    planningDeltaMs,
    planningPercentChange,
    sharedHitA,
    sharedHitB,
    sharedHitDelta,
    sharedReadA,
    sharedReadB,
    sharedReadDelta,
    totalBuffersA,
    totalBuffersB,
    totalBuffersDelta,
    totalBuffersPercentChange,
    cacheHitRatioA: planA.cacheHitRatio,
    cacheHitRatioB: planB.cacheHitRatio,
    primarySummaryA,
    primarySummaryB,
    primaryScanJoinChange: headlineChange,
    transitions,
    resolvedWarnings,
    newSuccesses,
    remainingWarnings,
  };
}
