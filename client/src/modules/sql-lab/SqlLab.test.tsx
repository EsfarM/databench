import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ChallengePicker } from './ChallengePicker';
import { PlanTreeDiff } from './PlanTreeDiff';
import { SqlLabPage } from './SqlLabPage';
import { api } from '../../api/client';
import type {
  AnalyzedPlan,
  BenchmarkResponse,
  CuratedIndexStatus,
  SqlChallenge,
} from '../../types/databench';

// Mock CodeMirror to a simple textarea in jsdom for fast deterministic unit tests
vi.mock('@uiw/react-codemirror', () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange?: (val: string) => void;
  }) => (
    <textarea
      data-testid="sql-editor"
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

const MOCK_CHALLENGES: SqlChallenge[] = [
  {
    id: 'non-sargable-date',
    title: 'Non-Sargable Date Filter',
    category: 'Indexing & Sargability',
    difficulty: 'Beginner',
    targetSpeedup: '4x - 10x faster',
    scenario: 'Filters orders using EXTRACT(YEAR FROM created_at) = 2025.',
    hint: 'Enable idx_orders_created_at and use a range filter.',
    recommendedIndexes: ['idx_orders_created_at'],
    queryA: 'SELECT COUNT(*) FROM warehouse.orders WHERE EXTRACT(YEAR FROM created_at) = 2025;',
    queryB:
      "SELECT COUNT(*) FROM warehouse.orders WHERE created_at >= '2025-01-01' AND created_at < '2026-01-01';",
  },
  {
    id: 'partial-index-hot-queue',
    title: 'Partial Index for Hot Queue',
    category: 'Partial Indexes',
    difficulty: 'Beginner',
    targetSpeedup: '15x - 80x faster',
    scenario: 'Polls the 50 newest pending orders out of 60,000 rows.',
    hint: 'Enable idx_orders_pending_partial.',
    recommendedIndexes: ['idx_orders_pending_partial'],
    queryA: "SELECT id FROM warehouse.orders WHERE LOWER(status) = 'pending' LIMIT 50;",
    queryB: "SELECT id FROM warehouse.orders WHERE status = 'pending' LIMIT 50;",
  },
];

const MOCK_INDEXES: CuratedIndexStatus[] = [
  {
    id: 'idx_orders_created_at',
    name: 'idx_orders_created_at',
    table: 'orders',
    kind: 'btree',
    columns: '(created_at)',
    description: 'B-Tree index on orders.created_at.',
    ddl: 'CREATE INDEX idx_orders_created_at ON warehouse.orders (created_at)',
    recommendedForChallenges: ['non-sargable-date'],
    enabled: false,
    sizeBytes: 0,
    sizePretty: '0 bytes',
    lastBuildTimeMs: null,
  },
];

const PLAN_A: AnalyzedPlan = {
  planningTimeMs: 0.25,
  executionTimeMs: 28.4,
  totalSharedHitBlocks: 912,
  totalSharedReadBlocks: 0,
  cacheHitRatio: 100,
  actualRows: 4800,
  nodeCount: 2,
  root: {
    id: 'n-0',
    nodeType: 'Sort',
    sortKey: ['region'],
    sortMethod: 'quicksort',
    sortSpaceType: 'Memory',
    sortSpaceUsedKb: 128,
    startupCost: 1900,
    totalCost: 1950,
    planRows: 200,
    actualRows: 4800,
    actualLoops: 1,
    actualRowsTotal: 4800,
    rowsRemovedByFilter: 0,
    actualTotalTimeMs: 28.0,
    exclusiveTimeMs: 4.0,
    percentOfTotal: 14.1,
    inclusivePercentOfTotal: 98.6,
    sharedHitBlocks: 912,
    sharedReadBlocks: 0,
    tempReadBlocks: 0,
    tempWrittenBlocks: 0,
    estimationRatio: 24,
    estimationDirection: 'under',
    estimationWarning: true,
    children: [
      {
        id: 'n-0-0',
        nodeType: 'Seq Scan',
        relationName: 'orders',
        filter: '(EXTRACT(year FROM created_at) = 2025)',
        startupCost: 0,
        totalCost: 1800,
        planRows: 300,
        actualRows: 4800,
        actualLoops: 1,
        actualRowsTotal: 4800,
        rowsRemovedByFilter: 55200,
        actualTotalTimeMs: 24.0,
        exclusiveTimeMs: 24.0,
        percentOfTotal: 84.5,
        inclusivePercentOfTotal: 84.5,
        sharedHitBlocks: 912,
        sharedReadBlocks: 0,
        tempReadBlocks: 0,
        tempWrittenBlocks: 0,
        estimationRatio: 16,
        estimationDirection: 'under',
        estimationWarning: true,
        children: [],
      },
    ],
  },
  insights: [
    {
      severity: 'warning',
      title: 'High-waste sequential scan on orders',
      detail: 'Sequential scan read 60,000 rows in orders and filtered out 92% of rows.',
      nodeId: 'n-0-0',
      nodeType: 'Seq Scan',
    },
  ],
};

const PLAN_B: AnalyzedPlan = {
  planningTimeMs: 0.18,
  executionTimeMs: 2.1,
  totalSharedHitBlocks: 42,
  totalSharedReadBlocks: 0,
  cacheHitRatio: 100,
  actualRows: 4800,
  nodeCount: 1,
  root: {
    id: 'n-0',
    nodeType: 'Index Only Scan',
    relationName: 'orders',
    indexName: 'idx_orders_created_at',
    startupCost: 0.42,
    totalCost: 120,
    planRows: 4800,
    actualRows: 4800,
    actualLoops: 1,
    actualRowsTotal: 4800,
    rowsRemovedByFilter: 0,
    heapFetches: 0,
    actualTotalTimeMs: 2.0,
    exclusiveTimeMs: 2.0,
    percentOfTotal: 95.2,
    inclusivePercentOfTotal: 95.2,
    sharedHitBlocks: 42,
    sharedReadBlocks: 0,
    tempReadBlocks: 0,
    tempWrittenBlocks: 0,
    estimationRatio: 1,
    estimationDirection: 'accurate',
    estimationWarning: false,
    children: [],
  },
  insights: [
    {
      severity: 'success',
      title: 'Index-only scan achieved on idx_orders_created_at',
      detail: 'Index-only scan on idx_orders_created_at returned 4,800 rows with 0 heap fetches.',
      nodeId: 'n-0',
      nodeType: 'Index Only Scan',
    },
  ],
};

describe('SQL Performance Lab UI components', () => {
  it('renders ChallengePicker and fires onSelect when a challenge is chosen', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClose = vi.fn();

    render(
      <ChallengePicker
        open={true}
        challenges={MOCK_CHALLENGES}
        activeChallengeId="non-sargable-date"
        onSelect={onSelect}
        onClose={onClose}
      />
    );

    expect(screen.getByText('Non-Sargable Date Filter')).toBeInTheDocument();
    expect(screen.getByText('Partial Index for Hot Queue')).toBeInTheDocument();

    await user.click(screen.getByText('Partial Index for Hot Queue'));
    expect(onSelect).toHaveBeenCalledWith(MOCK_CHALLENGES[1]);
    expect(onClose).toHaveBeenCalled();
  });

  it('renders PlanTreeDiff with execution nodes, estimation warning badge, and bottleneck insights', () => {
    render(<PlanTreeDiff planA={PLAN_A} planB={PLAN_B} />);

    // Plan nodes
    expect(screen.getByText('Seq Scan')).toBeInTheDocument();
    expect(screen.getByText('Index Only Scan')).toBeInTheDocument();
    expect(screen.getByText('using idx_orders_created_at')).toBeInTheDocument();

    // Row estimation accuracy warning badge
    expect(screen.getByText('Est off 16x')).toBeInTheDocument();

    // Bottleneck insights display
    expect(screen.getByText('High-waste sequential scan on orders')).toBeInTheDocument();
    expect(
      screen.getByText('Index-only scan achieved on idx_orders_created_at')
    ).toBeInTheDocument();
    expect(screen.getByText(/0 heap fetches/)).toBeInTheDocument();
  });

  it('loads default challenge on SqlLabPage and displays A/B benchmark speedup and equivalence', async () => {
    const user = userEvent.setup();
    vi.spyOn(api, 'getChallenges').mockResolvedValue(MOCK_CHALLENGES);
    vi.spyOn(api, 'getIndexes').mockResolvedValue(MOCK_INDEXES);

    const mockResult: BenchmarkResponse = {
      mode: 'ab',
      iterations: 3,
      plannerSettings: {
        enable_seqscan: true,
        enable_indexscan: true,
        enable_bitmapscan: true,
        enable_hashjoin: true,
        enable_mergejoin: true,
        enable_nestloop: true,
      },
      activeIndexes: ['idx_orders_created_at'],
      executedAt: new Date().toISOString(),
      queryA: {
        normalizedSql: MOCK_CHALLENGES[0].queryA,
        iterations: [
          {
            iteration: 1,
            executionTimeMs: 28.4,
            planningTimeMs: 0.25,
            sharedHitBlocks: 912,
            sharedReadBlocks: 0,
          },
        ],
        medianExecutionMs: 28.4,
        minExecutionMs: 27.1,
        maxExecutionMs: 30.2,
        medianPlanningMs: 0.25,
        totalSharedHitBlocks: 912,
        totalSharedReadBlocks: 0,
        cacheHitRatio: 100,
        actualRows: 4800,
        plan: PLAN_A,
        columns: ['count'],
        sampleRows: [{ count: 4800 }],
        fingerprint: 'abc123',
        fingerprintTruncated: false,
      },
      queryB: {
        normalizedSql: MOCK_CHALLENGES[0].queryB,
        iterations: [
          {
            iteration: 1,
            executionTimeMs: 2.1,
            planningTimeMs: 0.18,
            sharedHitBlocks: 42,
            sharedReadBlocks: 0,
          },
        ],
        medianExecutionMs: 2.1,
        minExecutionMs: 1.9,
        maxExecutionMs: 2.3,
        medianPlanningMs: 0.18,
        totalSharedHitBlocks: 42,
        totalSharedReadBlocks: 0,
        cacheHitRatio: 100,
        actualRows: 4800,
        plan: PLAN_B,
        columns: ['count'],
        sampleRows: [{ count: 4800 }],
        fingerprint: 'abc123',
        fingerprintTruncated: false,
      },
      comparison: {
        speedupFactor: 13.52,
        percentChange: -92.6,
        timeDeltaMs: 26.3,
        bufferDeltaBlocks: 870,
        bufferReductionPct: 95.4,
        winner: 'B',
      },
      equivalence: {
        matches: true,
        rowCountA: 4800,
        rowCountB: 4800,
        fingerprintA: 'abc123',
        fingerprintB: 'abc123',
        truncated: false,
        reason: 'Row counts and sorted output fingerprints match exactly.',
      },
    };

    vi.spyOn(api, 'runBenchmark').mockResolvedValue(mockResult);

    render(
      <MemoryRouter initialEntries={['/sql-lab']}>
        <SqlLabPage />
      </MemoryRouter>
    );

    // Wait for challenge to load
    expect(await screen.findByText('Non-Sargable Date Filter')).toBeInTheDocument();

    // Run benchmark
    await user.click(screen.getByRole('button', { name: /Run Benchmark/i }));

    expect(await screen.findByText(/13.52x faster/)).toBeInTheDocument();
    expect(screen.getByText('Output Matches')).toBeInTheDocument();
    expect(screen.getByText('High-waste sequential scan on orders')).toBeInTheDocument();

    // Open Copy PR Markdown modal from SQL Performance Lab results header
    await user.click(
      screen.getByRole('button', { name: /Copy PR Markdown/i })
    );
    const prPreview = screen.getByTestId('pr-markdown-preview');
    expect(prPreview).toHaveTextContent('| **Execution Time** | 28.40 ms | 2.10 ms |');
    expect(prPreview).toHaveTextContent('DataBench SQL Performance Lab');
  });
});
