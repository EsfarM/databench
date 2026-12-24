import { describe, expect, it } from 'vitest';
import { generatePrMarkdown } from './markdownExporter';
import { computePlanDiffSummary } from './planDiffMetrics';
import { parseExplainPlanInput } from './planInputParser';
import { SAMPLE_PLAN_PAIRS } from './samplePlans';

function parseSamplePair(index: number) {
  const sample = SAMPLE_PLAN_PAIRS[index];
  const resA = parseExplainPlanInput(sample.planAJson);
  const resB = parseExplainPlanInput(sample.planBJson);
  if (!resA.ok || !resB.ok) {
    throw new Error(`Failed to parse built-in sample #${index}`);
  }
  return { sample, planA: resA.plan, planB: resB.plan };
}

describe('planDiffMetrics and markdownExporter', () => {
  it('computes diff metrics and transitions for Sample 1 (Seq Scan + Disk Sort -> Index Only Scan)', () => {
    const { planA, planB } = parseSamplePair(0);
    const diff = computePlanDiffSummary(planA, planB);

    expect(diff.winner).toBe('B');
    expect(diff.speedupFactor).toBeGreaterThan(40);
    expect(diff.remainingWarnings.length).toBe(0);
    expect(diff.executionDeltaMs).toBeLessThan(0);
    expect(diff.totalBuffersDelta).toBeLessThan(0);
    expect(
      diff.transitions.some((t) => t.label === 'Disk sort eliminated')
    ).toBe(true);
    expect(
      diff.transitions.some((t) => t.label === 'Seq Scan -> Index Only Scan')
    ).toBe(true);
    expect(diff.resolvedWarnings.length).toBeGreaterThan(0);
    expect(diff.newSuccesses.length).toBeGreaterThan(0);
  });

  it('computes diff metrics and resolves >10x row misprediction for Sample 2 (Nested Loop -> Hash Join)', () => {
    const { planA, planB } = parseSamplePair(1);
    const diff = computePlanDiffSummary(planA, planB);

    expect(diff.winner).toBe('B');
    expect(diff.speedupFactor).toBeGreaterThan(5);
    expect(
      diff.transitions.some((t) => t.label === 'Nested Loop -> Hash Join')
    ).toBe(true);
    expect(
      diff.transitions.some((t) =>
        t.label.includes('Row estimate misprediction resolved')
      )
    ).toBe(true);
    expect(
      diff.resolvedWarnings.some((w) => w.title.includes('Row estimate off'))
    ).toBe(true);
  });

  it('generates a GitHub-ready PR Markdown table without SQL details when includeSql is false', () => {
    const { sample, planA, planB } = parseSamplePair(0);
    const md = generatePrMarkdown({
      labelA: sample.labelA,
      labelB: sample.labelB,
      planA,
      planB,
      sqlA: sample.sqlA,
      sqlB: sample.sqlB,
      includeSql: false,
    });

    expect(md).toContain(`| Metric | ${sample.labelA} | ${sample.labelB} | Delta |`);
    expect(md).toContain('| **Execution Time** | 184.62 ms | 4.20 ms |');
    expect(md).toContain('| **Planning Time** | 0.42 ms | 0.31 ms |');
    expect(md).toContain('| **Shared Buffers Read** | 1,840 blocks | 0 blocks |');
    expect(md).toContain('| **Shared Buffers Hit** | 1,420 blocks | 148 blocks |');
    expect(md).toContain('| **Primary Scan / Join Change** |');
    expect(md).toContain('**Key Bottleneck Findings**');
    expect(md).toContain('Disk sort eliminated');
    expect(md).not.toContain('<details>');
    // Zero em dashes allowed anywhere
    expect(md).not.toContain('\u2014');
  });

  it('includes a collapsed <details> block with SQL snippets when includeSql is true', () => {
    const { sample, planA, planB } = parseSamplePair(1);
    const md = generatePrMarkdown({
      labelA: sample.labelA,
      labelB: sample.labelB,
      planA,
      planB,
      sqlA: sample.sqlA,
      sqlB: sample.sqlB,
      includeSql: true,
    });

    expect(md).toContain('<details>');
    expect(md).toContain('<summary>SQL Snippets</summary>');
    expect(md).toContain('```sql');
    expect(md).toContain('SELECT c.account_tier');
    expect(md).toContain('</details>');
    expect(md).not.toContain('\u2014');
  });

  it('generates clean Markdown for single-plan inspection mode', () => {
    const { planA } = parseSamplePair(0);
    const md = generatePrMarkdown({
      labelA: 'Production Query',
      planA,
      planB: null,
    });

    expect(md).toContain('| Metric | Production Query |');
    expect(md).toContain('| **Execution Time** | 184.62 ms |');
    expect(md).toContain('**Key Findings**');
    expect(md).not.toContain('\u2014');
  });
});
