import type { AnalyzedPlan } from './planAnalyzer';
import { computePlanDiffSummary } from './planDiffMetrics';

export interface PrMarkdownExportOptions {
  title?: string;
  labelA?: string;
  labelB?: string;
  planA: AnalyzedPlan;
  planB?: AnalyzedPlan | null;
  sqlA?: string;
  sqlB?: string;
  includeSql?: boolean;
  sourceLabel?: string;
  equivalenceNote?: string;
  iterationsNote?: string;
}

function formatSignedMs(deltaMs: number): string {
  const sign = deltaMs > 0 ? '+' : '';
  return `${sign}${deltaMs.toFixed(2)} ms`;
}

function formatSignedPct(pct: number): string {
  const sign = pct > 0 ? '+' : '';
  return `${sign}${pct.toFixed(1)}%`;
}

function formatSignedBlocks(delta: number): string {
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toLocaleString('en-US')} blocks`;
}

function formatBlocks(count: number): string {
  return `${count.toLocaleString('en-US')} blocks`;
}

function escapeTableCell(value: string): string {
  return value.replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').trim();
}

export function generatePrMarkdown(options: PrMarkdownExportOptions): string {
  const {
    title = 'PostgreSQL Execution Plan Diff',
    labelA = 'Baseline',
    labelB = 'Optimized',
    planA,
    planB = null,
    sqlA,
    sqlB,
    includeSql = false,
    sourceLabel = 'DataBench Plan Diff (100% local in browser)',
    equivalenceNote,
    iterationsNote,
  } = options;

  const lines: string[] = [];
  lines.push(`### ${title}`);

  const metaNotes: string[] = [];
  if (iterationsNote) metaNotes.push(iterationsNote);
  if (equivalenceNote) metaNotes.push(equivalenceNote);
  if (metaNotes.length > 0) {
    lines.push('');
    lines.push(`> ${metaNotes.join(' | ')}`);
  }

  lines.push('');

  if (planB) {
    const diff = computePlanDiffSummary(planA, planB);
    const colA = escapeTableCell(labelA);
    const colB = escapeTableCell(labelB);

    const speedupSuffix =
      diff.winner === 'B'
        ? `, ${diff.speedupFactor.toFixed(2)}x faster`
        : diff.winner === 'A'
          ? `, ${(1 / Math.max(diff.speedupFactor, 0.01)).toFixed(2)}x slower`
          : '';

    const execDeltaCell = `${formatSignedMs(diff.executionDeltaMs)} (${formatSignedPct(
      diff.executionPercentChange
    )}${speedupSuffix})`;

    const planDeltaCell = `${formatSignedMs(diff.planningDeltaMs)} (${formatSignedPct(
      diff.planningPercentChange
    )})`;

    const readDeltaPct =
      diff.sharedReadA === 0
        ? diff.sharedReadB === 0
          ? '0.0%'
          : '+100.0%'
        : formatSignedPct(((diff.sharedReadB - diff.sharedReadA) / diff.sharedReadA) * 100);

    const hitDeltaPct =
      diff.sharedHitA === 0
        ? diff.sharedHitB === 0
          ? '0.0%'
          : '+100.0%'
        : formatSignedPct(((diff.sharedHitB - diff.sharedHitA) / diff.sharedHitA) * 100);

    lines.push(`| Metric | ${colA} | ${colB} | Delta |`);
    lines.push('| :--- | ---: | ---: | :--- |');
    lines.push(
      `| **Execution Time** | ${diff.executionTimeAMs.toFixed(2)} ms | ${diff.executionTimeBMs.toFixed(2)} ms | ${execDeltaCell} |`
    );
    lines.push(
      `| **Planning Time** | ${diff.planningTimeAMs.toFixed(2)} ms | ${diff.planningTimeBMs.toFixed(2)} ms | ${planDeltaCell} |`
    );
    lines.push(
      `| **Shared Buffers Read** | ${formatBlocks(diff.sharedReadA)} | ${formatBlocks(diff.sharedReadB)} | ${formatSignedBlocks(diff.sharedReadDelta)} (${readDeltaPct}) |`
    );
    lines.push(
      `| **Shared Buffers Hit** | ${formatBlocks(diff.sharedHitA)} | ${formatBlocks(diff.sharedHitB)} | ${formatSignedBlocks(diff.sharedHitDelta)} (${hitDeltaPct}) |`
    );
    lines.push(
      `| **Primary Scan / Join Change** | ${escapeTableCell(diff.primarySummaryA)} | ${escapeTableCell(diff.primarySummaryB)} | ${escapeTableCell(diff.primaryScanJoinChange)} |`
    );

    lines.push('');
    lines.push('**Key Bottleneck Findings**');

    let bulletCount = 0;
    for (const transition of diff.transitions) {
      const prefix =
        transition.kind === 'improved'
          ? 'Improved'
          : transition.kind === 'regressed'
            ? 'Regressed'
            : 'Changed';
      lines.push(`- **${prefix}:** ${transition.label} - ${transition.detail}`);
      bulletCount += 1;
    }

    for (const resolved of diff.resolvedWarnings) {
      lines.push(`- **Resolved:** ${resolved.title}`);
      bulletCount += 1;
    }

    for (const success of diff.newSuccesses) {
      lines.push(`- **Achieved:** ${success.title}`);
      bulletCount += 1;
    }

    for (const remaining of diff.remainingWarnings) {
      lines.push(`- **Remaining Warning:** ${remaining.title}`);
      bulletCount += 1;
    }

    if (bulletCount === 0) {
      lines.push('- No bottleneck warnings detected in either plan.');
    }
  } else {
    const colA = escapeTableCell(labelA);
    lines.push(`| Metric | ${colA} |`);
    lines.push('| :--- | ---: |');
    lines.push(`| **Execution Time** | ${planA.executionTimeMs.toFixed(2)} ms |`);
    lines.push(`| **Planning Time** | ${planA.planningTimeMs.toFixed(2)} ms |`);
    lines.push(`| **Shared Buffers Read** | ${formatBlocks(planA.totalSharedReadBlocks)} |`);
    lines.push(`| **Shared Buffers Hit** | ${formatBlocks(planA.totalSharedHitBlocks)} |`);
    lines.push(`| **Buffer Cache Hit Ratio** | ${planA.cacheHitRatio.toFixed(1)}% |`);
    lines.push(`| **Root Operator** | ${escapeTableCell(planA.root.nodeType)} |`);

    lines.push('');
    lines.push('**Key Findings**');
    if (planA.insights.length === 0) {
      lines.push('- No significant bottlenecks detected.');
    } else {
      for (const ins of planA.insights) {
        const tag =
          ins.severity === 'warning'
            ? 'Warning'
            : ins.severity === 'success'
              ? 'Good'
              : 'Info';
        lines.push(`- **${tag}:** ${ins.title} - ${ins.detail}`);
      }
    }
  }

  const trimmedSqlA = sqlA?.trim() ?? '';
  const trimmedSqlB = sqlB?.trim() ?? '';
  if (includeSql && (trimmedSqlA || trimmedSqlB)) {
    lines.push('');
    lines.push('<details>');
    lines.push('<summary>SQL Snippets</summary>');

    if (trimmedSqlA) {
      lines.push('');
      lines.push(`#### ${labelA}`);
      lines.push('```sql');
      lines.push(trimmedSqlA);
      lines.push('```');
    }

    if (planB && trimmedSqlB) {
      lines.push('');
      lines.push(`#### ${labelB}`);
      lines.push('```sql');
      lines.push(trimmedSqlB);
      lines.push('```');
    }

    lines.push('');
    lines.push('</details>');
  }

  lines.push('');
  lines.push(`_Generated with ${sourceLabel}_`);

  return lines.join('\n');
}
