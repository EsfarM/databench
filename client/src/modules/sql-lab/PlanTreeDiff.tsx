import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Layers,
  Zap,
} from 'lucide-react';
import type {
  AnalyzedPlan,
  AnalyzedPlanNode,
  PlanInsight,
} from '../../types/databench';

interface PlanTreeDiffProps {
  planA: AnalyzedPlan;
  planB: AnalyzedPlan | null;
  labelA?: string;
  labelB?: string;
}

function getNodeBadgeClass(nodeType: string): string {
  if (nodeType === 'Seq Scan') {
    return 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300';
  }
  if (nodeType === 'Index Only Scan') {
    return 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300';
  }
  if (
    nodeType.includes('Index Scan') ||
    nodeType === 'Bitmap Heap Scan'
  ) {
    return 'border-cyan-500/30 bg-cyan-500/10 text-cyan-700 dark:text-cyan-300';
  }
  if (nodeType === 'Sort' || nodeType === 'Incremental Sort') {
    return 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  }
  if (nodeType.includes('Join') || nodeType === 'Nested Loop') {
    return 'border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300';
  }
  return 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300';
}

function getBarColor(pct: number): string {
  if (pct >= 50) return 'bg-rose-500';
  if (pct >= 20) return 'bg-amber-500';
  return 'bg-cyan-500';
}

interface PlanNodeRowProps {
  node: AnalyzedPlanNode;
  depth: number;
  expandedIds: Set<string>;
  onToggle: (id: string) => void;
}

function PlanNodeRow({ node, depth, expandedIds, onToggle }: PlanNodeRowProps) {
  const hasChildren = node.children.length > 0;
  const isExpanded = expandedIds.has(node.id);

  return (
    <div>
      <div
        style={{ paddingLeft: `${depth * 18 + 8}px` }}
        className="group border-b border-slate-100 py-2.5 pr-3 transition hover:bg-slate-50/80 dark:border-slate-800/70 dark:hover:bg-slate-800/40"
      >
        {/* Top line: chevron + node type + target + timing */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {hasChildren ? (
              <button
                type="button"
                onClick={() => onToggle(node.id)}
                aria-label={isExpanded ? 'Collapse node' : 'Expand node'}
                className="rounded p-0.5 text-slate-400 hover:bg-slate-200 hover:text-slate-800 dark:hover:bg-slate-700 dark:hover:text-white"
              >
                {isExpanded ? (
                  <ChevronDown className="h-3.5 w-3.5" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5" />
                )}
              </button>
            ) : (
              <span className="inline-block w-4" />
            )}

            <span
              className={`inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold ${getNodeBadgeClass(
                node.nodeType
              )}`}
            >
              {node.nodeType}
            </span>

            {node.relationName && (
              <span className="truncate font-mono text-xs font-medium text-slate-800 dark:text-slate-200">
                {node.relationName}
              </span>
            )}

            {node.indexName && (
              <span className="truncate rounded bg-emerald-500/10 px-1.5 py-0.5 font-mono text-[11px] text-emerald-700 dark:text-emerald-300">
                using {node.indexName}
              </span>
            )}

            {node.joinType && (
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                ({node.joinType})
              </span>
            )}

            {node.estimationWarning && (
              <span
                title={`Planner estimated ${node.planRows} rows vs actual ${node.actualRows} rows`}
                className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-700 dark:text-amber-300"
              >
                <AlertTriangle className="h-2.5 w-2.5" />
                Est off {node.estimationRatio}x
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 font-mono text-[11px]">
            <span className="text-slate-500 dark:text-slate-400" title="Exclusive time (this node only)">
              excl{' '}
              <strong className="text-slate-900 dark:text-slate-100">
                {node.exclusiveTimeMs.toFixed(2)} ms
              </strong>
            </span>
            <span className="text-slate-400 dark:text-slate-500" title="Inclusive time (including children)">
              incl {node.actualTotalTimeMs.toFixed(2)} ms
            </span>
            <span className="w-11 text-right font-semibold text-slate-700 dark:text-slate-300">
              {node.percentOfTotal.toFixed(1)}%
            </span>
          </div>
        </div>

        {/* Runtime proportion bar */}
        <div className="mt-1.5 ml-6 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800">
          <div
            className={`h-full rounded-full transition-all ${getBarColor(node.percentOfTotal)}`}
            style={{ width: `${Math.max(node.percentOfTotal, 1.5)}%` }}
          />
        </div>

        {/* Metrics metadata row */}
        <div className="mt-1.5 ml-6 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-slate-500 dark:text-slate-400">
          <span>
            rows:{' '}
            <strong className="text-slate-700 dark:text-slate-200">
              {node.actualRowsTotal.toLocaleString('en-US')}
            </strong>{' '}
            (est {node.planRows.toLocaleString('en-US')}
            {node.actualLoops > 1 ? `, ${node.actualLoops} loops` : ''})
          </span>

          {(node.sharedHitBlocks > 0 || node.sharedReadBlocks > 0) && (
            <span>
              buffers: hit{' '}
              <strong className="text-slate-700 dark:text-slate-200">
                {node.sharedHitBlocks.toLocaleString('en-US')}
              </strong>
              {node.sharedReadBlocks > 0 && (
                <span className="text-amber-600 dark:text-amber-400">
                  {' '}
                  / read {node.sharedReadBlocks.toLocaleString('en-US')}
                </span>
              )}
            </span>
          )}

          {node.rowsRemovedByFilter > 0 && (
            <span className="text-rose-600 dark:text-rose-400">
              filtered: {node.rowsRemovedByFilter.toLocaleString('en-US')}
            </span>
          )}

          {typeof node.heapFetches === 'number' && (
            <span
              className={
                node.heapFetches === 0
                  ? 'font-semibold text-emerald-600 dark:text-emerald-400'
                  : 'text-slate-500 dark:text-slate-400'
              }
            >
              heap fetches: {node.heapFetches}
            </span>
          )}

          {node.sortMethod && (
            <span>
              sort: {node.sortMethod} ({node.sortSpaceType}, {node.sortSpaceUsedKb} kB)
            </span>
          )}
        </div>

        {/* Filter / condition snippets */}
        {(node.filter || node.indexCond || node.hashCond || node.sortKey) && (
          <div className="mt-1 ml-6 space-y-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {node.indexCond && (
              <div className="truncate">
                <span className="text-cyan-600 dark:text-cyan-400">Index Cond:</span>{' '}
                {node.indexCond}
              </div>
            )}
            {node.filter && (
              <div className="truncate">
                <span className="text-amber-600 dark:text-amber-400">Filter:</span>{' '}
                {node.filter}
              </div>
            )}
            {node.hashCond && (
              <div className="truncate">
                <span className="text-violet-600 dark:text-violet-400">Hash Cond:</span>{' '}
                {node.hashCond}
              </div>
            )}
            {node.sortKey && node.sortKey.length > 0 && (
              <div className="truncate">
                <span className="text-slate-400">Sort Key:</span> {node.sortKey.join(', ')}
              </div>
            )}
          </div>
        )}
      </div>

      {hasChildren && isExpanded && (
        <div>
          {node.children.map((child) => (
            <PlanNodeRow
              key={child.id}
              node={child}
              depth={depth + 1}
              expandedIds={expandedIds}
              onToggle={onToggle}
            />
          ))}
        </div>
      )}
    </div>
  );
}

function collectAllIds(node: AnalyzedPlanNode): string[] {
  return [node.id, ...node.children.flatMap(collectAllIds)];
}

function PlanPane({
  label,
  accent,
  plan,
}: {
  label: string;
  accent: 'amber' | 'emerald';
  plan: AnalyzedPlan;
}) {
  const [expandedIds, setExpandedIds] = useState<Set<string>>(
    () => new Set(collectAllIds(plan.root))
  );

  const toggleNode = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const expandAll = () => setExpandedIds(new Set(collectAllIds(plan.root)));
  const collapseAll = () => setExpandedIds(new Set());

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
      <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex h-5 w-5 items-center justify-center rounded font-mono text-[11px] font-bold ${
              accent === 'amber'
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {accent === 'amber' ? 'A' : 'B'}
          </span>
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            {label}
          </span>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            ({plan.nodeCount} nodes, {plan.executionTimeMs.toFixed(2)} ms)
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={expandAll}
            className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            Expand
          </button>
          <span className="text-slate-300 dark:text-slate-700">|</span>
          <button
            type="button"
            onClick={collapseAll}
            className="text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
          >
            Collapse
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <PlanNodeRow
          node={plan.root}
          depth={0}
          expandedIds={expandedIds}
          onToggle={toggleNode}
        />
      </div>
    </div>
  );
}

function InsightList({
  title,
  insights,
}: {
  title: string;
  insights: PlanInsight[];
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
      <div className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
        <Zap className="h-3.5 w-3.5 text-cyan-500" />
        <span>{title}</span>
      </div>

      {insights.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400">
          No significant bottlenecks detected in this execution plan.
        </p>
      ) : (
        <ul className="space-y-2.5">
          {insights.map((insight, idx) => (
            <li
              key={`${insight.title}-${idx}`}
              className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs ${
                insight.severity === 'warning'
                  ? 'border-amber-500/25 bg-amber-500/5 text-amber-900 dark:text-amber-100'
                  : insight.severity === 'success'
                    ? 'border-emerald-500/25 bg-emerald-500/5 text-emerald-900 dark:text-emerald-100'
                    : 'border-cyan-500/25 bg-cyan-500/5 text-slate-800 dark:text-slate-200'
              }`}
            >
              {insight.severity === 'warning' ? (
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              ) : insight.severity === 'success' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
              ) : (
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-500" />
              )}
              <div className="min-w-0">
                <div className="font-semibold">{insight.title}</div>
                <p className="mt-0.5 leading-relaxed opacity-85">{insight.detail}</p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function PlanTreeDiff({
  planA,
  planB,
  labelA,
  labelB,
}: PlanTreeDiffProps) {
  const paneLabelA =
    labelA?.trim() || (planB ? 'Query A Plan (Baseline)' : 'Execution Plan');
  const paneLabelB = labelB?.trim() || 'Query B Plan (Optimized)';
  const insightTitleA = labelA?.trim()
    ? `${labelA.trim()} Insights`
    : planB
      ? 'Query A Bottleneck Insights'
      : 'Bottleneck Insights';
  const insightTitleB = labelB?.trim()
    ? `${labelB.trim()} Insights`
    : 'Query B Optimization Insights';

  return (
    <div className="space-y-4">
      {/* Bottleneck Insights section */}
      <div
        className={`grid gap-4 ${planB ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}
      >
        <InsightList title={insightTitleA} insights={planA.insights} />
        {planB && (
          <InsightList title={insightTitleB} insights={planB.insights} />
        )}
      </div>

      {/* Execution Plan Diff Tree */}
      <div>
        <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-indigo-500" />
          <span>
            {planB
              ? 'Side-by-Side Execution Plan Tree (EXPLAIN ANALYZE, BUFFERS)'
              : 'Execution Plan Tree (EXPLAIN ANALYZE, BUFFERS)'}
          </span>
        </div>
        <div
          className={`grid gap-4 ${planB ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'}`}
        >
          <PlanPane
            key={`plan-a-${planA.executionTimeMs}-${planA.nodeCount}-${paneLabelA}`}
            label={paneLabelA}
            accent="amber"
            plan={planA}
          />
          {planB && (
            <PlanPane
              key={`plan-b-${planB.executionTimeMs}-${planB.nodeCount}-${paneLabelB}`}
              label={paneLabelB}
              accent="emerald"
              plan={planB}
            />
          )}
        </div>
      </div>
    </div>
  );
}
