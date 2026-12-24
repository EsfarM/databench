import { describe, expect, it } from 'vitest';
import {
  analyzeExplainJson,
  type RawExplainEnvelope,
} from '../src/modules/sql-lab/planAnalyzer.js';

describe('planAnalyzer EXPLAIN JSON parser and insight engine', () => {
  it('computes exclusive times, buffer metrics, estimation warning, and Seq Scan insights', () => {
    const fixture: RawExplainEnvelope[] = [
      {
        Plan: {
          'Node Type': 'Sort',
          'Startup Cost': 3120.5,
          'Total Cost': 3150.2,
          'Plan Rows': 2400,
          'Actual Startup Time': 24.1,
          'Actual Total Time': 25.0,
          'Actual Rows': 2400,
          'Actual Loops': 1,
          'Sort Key': ['order_id'],
          'Sort Method': 'quicksort',
          'Sort Space Used': 256,
          'Sort Space Type': 'Memory',
          'Shared Hit Blocks': 920,
          'Shared Read Blocks': 80,
          Plans: [
            {
              'Node Type': 'Seq Scan',
              'Relation Name': 'order_items',
              Schema: 'warehouse',
              Alias: 'order_items',
              'Startup Cost': 0.0,
              'Total Cost': 2850.0,
              'Plan Rows': 150,
              'Actual Startup Time': 0.04,
              'Actual Total Time': 20.0,
              'Actual Rows': 2400,
              'Actual Loops': 1,
              Filter: '(order_id + 0) <= 2000',
              'Rows Removed by Filter': 117600,
              'Shared Hit Blocks': 920,
              'Shared Read Blocks': 80,
            },
          ],
        },
        'Planning Time': 0.35,
        'Execution Time': 25.5,
      },
    ];

    const analyzed = analyzeExplainJson(fixture);

    expect(analyzed.planningTimeMs).toBe(0.35);
    expect(analyzed.executionTimeMs).toBe(25.5);
    expect(analyzed.totalSharedHitBlocks).toBe(920);
    expect(analyzed.totalSharedReadBlocks).toBe(80);
    expect(analyzed.cacheHitRatio).toBe(92);
    expect(analyzed.nodeCount).toBe(2);

    // Root Sort exclusive time should be 25.0 - 20.0 = 5.0 ms
    expect(analyzed.root.nodeType).toBe('Sort');
    expect(analyzed.root.exclusiveTimeMs).toBe(5);

    const seqScan = analyzed.root.children[0];
    expect(seqScan.nodeType).toBe('Seq Scan');
    expect(seqScan.exclusiveTimeMs).toBe(20);
    expect(seqScan.rowsRemovedByFilter).toBe(117600);
    // 2400 actual vs 150 planned => 16x under-estimate => warning flagged
    expect(seqScan.estimationRatio).toBe(16);
    expect(seqScan.estimationDirection).toBe('under');
    expect(seqScan.estimationWarning).toBe(true);

    // Insights should surface Seq Scan waste, in-memory sort, and estimation mismatch
    expect(
      analyzed.insights.some(
        (ins) =>
          ins.severity === 'warning' &&
          ins.detail.includes('order_items') &&
          ins.detail.includes('98%')
      )
    ).toBe(true);

    expect(
      analyzed.insights.some(
        (ins) => ins.severity === 'warning' && ins.title.includes('Row estimate off by 16x')
      )
    ).toBe(true);
  });

  it('recognizes zero-heap-fetch Index-Only Scans as a success insight', () => {
    const fixture: RawExplainEnvelope[] = [
      {
        Plan: {
          'Node Type': 'Index Only Scan',
          'Relation Name': 'order_items',
          'Index Name': 'idx_order_items_order_covering',
          'Startup Cost': 0.42,
          'Total Cost': 85.2,
          'Plan Rows': 2100,
          'Actual Startup Time': 0.03,
          'Actual Total Time': 1.25,
          'Actual Rows': 2050,
          'Actual Loops': 1,
          'Heap Fetches': 0,
          'Shared Hit Blocks': 24,
          'Shared Read Blocks': 0,
        },
        'Planning Time': 0.18,
        'Execution Time': 1.32,
      },
    ];

    const analyzed = analyzeExplainJson(fixture);
    expect(analyzed.root.heapFetches).toBe(0);
    expect(analyzed.root.estimationWarning).toBe(false);
    expect(analyzed.cacheHitRatio).toBe(100);
    expect(
      analyzed.insights.some(
        (ins) =>
          ins.severity === 'success' &&
          ins.detail.includes('0 heap fetches') &&
          ins.detail.includes('idx_order_items_order_covering')
      )
    ).toBe(true);
  });

  it('flags external disk sorts and repeated nested loop sequential scans', () => {
    const fixture: RawExplainEnvelope[] = [
      {
        Plan: {
          'Node Type': 'Sort',
          'Sort Key': ['created_at DESC'],
          'Sort Method': 'external merge',
          'Sort Space Type': 'Disk',
          'Sort Space Used': 4096,
          'Plan Rows': 5000,
          'Actual Total Time': 140.0,
          'Actual Rows': 5000,
          'Actual Loops': 1,
          'Shared Hit Blocks': 400,
          'Shared Read Blocks': 200,
          Plans: [
            {
              'Node Type': 'Nested Loop',
              'Plan Rows': 5000,
              'Actual Total Time': 110.0,
              'Actual Rows': 5000,
              'Actual Loops': 1,
              Plans: [
                {
                  'Node Type': 'Seq Scan',
                  'Relation Name': 'customers',
                  'Plan Rows': 600,
                  'Actual Total Time': 2.0,
                  'Actual Rows': 600,
                  'Actual Loops': 1,
                },
                {
                  'Node Type': 'Seq Scan',
                  'Relation Name': 'orders',
                  'Plan Rows': 8,
                  'Actual Total Time': 0.15,
                  'Actual Rows': 8,
                  'Actual Loops': 600,
                },
              ],
            },
          ],
        },
        'Planning Time': 0.4,
        'Execution Time': 141.2,
      },
    ];

    const analyzed = analyzeExplainJson(fixture);

    expect(
      analyzed.insights.some(
        (ins) => ins.severity === 'warning' && ins.title.includes('External disk sort')
      )
    ).toBe(true);
    expect(
      analyzed.insights.some(
        (ins) => ins.severity === 'warning' && ins.title.includes('Nested Loop')
      )
    ).toBe(true);
    expect(
      analyzed.insights.some(
        (ins) => ins.severity === 'info' && ins.title.includes('Cold buffer disk reads')
      )
    ).toBe(true);
  });
});
