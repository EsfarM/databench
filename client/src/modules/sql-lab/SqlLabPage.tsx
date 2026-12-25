import { useCallback, useEffect, useRef, useState } from 'react';
import {
  useLocation,
  useNavigate,
  useOutletContext,
  useParams,
} from 'react-router-dom';
import {
  AlertCircle,
  Bookmark,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  FileText,
  History,
  Lightbulb,
  Loader2,
  Play,
  SlidersHorizontal,
  Sparkles,
  Table2,
  XCircle,
  Zap,
} from 'lucide-react';
import { api } from '../../api/client';
import type { WorkbenchOutletContext } from '../../core/AppShell';
import {
  DEFAULT_PLANNER_SETTINGS,
  type BenchmarkResponse,
  type CuratedIndexStatus,
  type PlannerSettings,
  type QueryBenchmarkMetrics,
  type SavedBenchmarkSummary,
  type SqlChallenge,
} from '../../types/databench';
import { ChallengePicker } from './ChallengePicker';
import { EditorPanel } from './EditorPanel';
import { IndexPanel } from './IndexPanel';
import { PlanTreeDiff } from './PlanTreeDiff';
import { RunHistory } from './RunHistory';
import { PrMarkdownModal } from '../plan-diff/PrMarkdownModal';

function MetricCard({
  label,
  accent,
  metrics,
}: {
  label: string;
  accent: 'amber' | 'emerald';
  metrics: QueryBenchmarkMetrics;
}) {
  const maxIter = Math.max(
    ...metrics.iterations.map((i) => i.executionTimeMs),
    0.001
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
      <div className="flex items-center justify-between gap-2">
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
        </div>
        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300">
          {metrics.plan.root.nodeType}
        </span>
      </div>

      {/* Primary latency figure */}
      <div className="mt-3 flex items-baseline gap-2">
        <span className="font-mono text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
          {metrics.medianExecutionMs.toFixed(2)}
        </span>
        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
          ms median
        </span>
        <span className="ml-auto font-mono text-[11px] text-slate-500 dark:text-slate-400">
          min {metrics.minExecutionMs.toFixed(2)} / max{' '}
          {metrics.maxExecutionMs.toFixed(2)} ms
        </span>
      </div>

      {/* Key metrics grid */}
      <div className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 font-mono text-[11px] dark:border-slate-800">
        <div>
          <div className="text-[10px] uppercase text-slate-400">Planning</div>
          <div className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">
            {metrics.medianPlanningMs.toFixed(2)} ms
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-400">Buffers Hit / Read</div>
          <div className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">
            {metrics.totalSharedHitBlocks.toLocaleString('en-US')} /{' '}
            <span
              className={
                metrics.totalSharedReadBlocks > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : ''
              }
            >
              {metrics.totalSharedReadBlocks.toLocaleString('en-US')}
            </span>
          </div>
        </div>
        <div>
          <div className="text-[10px] uppercase text-slate-400">Rows Returned</div>
          <div className="mt-0.5 font-semibold text-slate-700 dark:text-slate-200">
            {metrics.actualRows.toLocaleString('en-US')}
          </div>
        </div>
      </div>

      {/* Iteration sparkbars (cold vs warm) */}
      {metrics.iterations.length > 1 && (
        <div className="mt-3 border-t border-slate-100 pt-2.5 dark:border-slate-800">
          <div className="mb-1 flex items-center justify-between text-[10px] text-slate-400">
            <span>Cold vs. Warm Runs ({metrics.iterations.length} iterations)</span>
            <span className="font-mono">{metrics.cacheHitRatio}% cache hit</span>
          </div>
          <div className="flex items-end gap-1.5">
            {metrics.iterations.map((iter) => {
              const pct = Math.max(12, (iter.executionTimeMs / maxIter) * 100);
              return (
                <div
                  key={iter.iteration}
                  className="flex flex-1 flex-col items-center gap-1"
                  title={`Run #${iter.iteration}: ${iter.executionTimeMs.toFixed(2)} ms`}
                >
                  <div className="flex h-6 w-full items-end rounded bg-slate-100 p-0.5 dark:bg-slate-800/80">
                    <div
                      className={`w-full rounded-sm ${
                        accent === 'amber' ? 'bg-amber-500/80' : 'bg-emerald-500/80'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="font-mono text-[9px] text-slate-400">
                    {iter.executionTimeMs.toFixed(1)}ms
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

export function SqlLabPage() {
  const { runId } = useParams<{ runId?: string }>();
  const location = useLocation();
  const navigate = useNavigate();
  const outletContext = useOutletContext<WorkbenchOutletContext | undefined>();
  const refreshHealth = outletContext?.refreshHealth;
  const challengeModalSignal = outletContext?.challengeModalSignal ?? 0;

  const [challenges, setChallenges] = useState<SqlChallenge[]>([]);
  const [activeChallenge, setActiveChallenge] = useState<SqlChallenge | null>(null);
  const [mode, setMode] = useState<'ab' | 'single'>('ab');
  const [iterations, setIterations] = useState<1 | 3 | 5>(3);
  const [queryA, setQueryA] = useState('');
  const [queryB, setQueryB] = useState('');
  const [plannerSettings, setPlannerSettings] = useState<PlannerSettings>({
    ...DEFAULT_PLANNER_SETTINGS,
  });

  const [indexes, setIndexes] = useState<CuratedIndexStatus[]>([]);
  const [togglingIndexId, setTogglingIndexId] = useState<string | null>(null);
  const [resettingIndexes, setResettingIndexes] = useState(false);

  const [benchmark, setBenchmark] = useState<BenchmarkResponse | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [showChallenges, setShowChallenges] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [showIndexes, setShowIndexes] = useState(true);
  const [showHint, setShowHint] = useState(false);
  const [showSampleRows, setShowSampleRows] = useState(false);
  const [showPrModal, setShowPrModal] = useState(false);

  const [recentRuns, setRecentRuns] = useState<SavedBenchmarkSummary[]>([]);
  const [loadingRuns, setLoadingRuns] = useState(false);
  const [savingRun, setSavingRun] = useState(false);
  const [savedPermalink, setSavedPermalink] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [loadedRunTitle, setLoadedRunTitle] = useState<string | null>(null);

  const initializedRef = useRef(false);

  // Load initial challenges and curated indexes
  useEffect(() => {
    let active = true;

    async function loadInitial() {
      try {
        const [chList, idxList] = await Promise.all([
          api.getChallenges(),
          api.getIndexes(),
        ]);
        if (!active) return;

        setChallenges(chList);
        setIndexes(idxList);

        if (!runId && !initializedRef.current && chList.length > 0) {
          initializedRef.current = true;
          const first = chList[0];
          setActiveChallenge(first);
          setQueryA(first.queryA);
          setQueryB(first.queryB);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to load SQL Lab metadata.'
          );
        }
      }
    }

    void loadInitial();
    return () => {
      active = false;
    };
  }, [runId]);

  // Load saved permalink run when /sql-lab/run/:runId is visited
  useEffect(() => {
    if (!runId) {
      setLoadedRunTitle(null);
      return;
    }

    let active = true;
    async function loadSavedRun(id: string) {
      setError(null);
      try {
        const record = await api.getRun(id);
        if (!active) return;
        initializedRef.current = true;
        setMode(record.mode);
        setIterations(record.iterations);
        setQueryA(record.queryA);
        setQueryB(record.queryB ?? '');
        setPlannerSettings(record.plannerSettings);
        setBenchmark(record.result);
        setLoadedRunTitle(record.title);
        setSavedPermalink(`/sql-lab/run/${record.id}`);

        if (record.challengeId) {
          setActiveChallenge((prev) => {
            if (prev?.id === record.challengeId) return prev;
            return null;
          });
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Failed to load saved benchmark run.'
          );
        }
      }
    }

    void loadSavedRun(runId);
    return () => {
      active = false;
    };
  }, [runId]);

  // Open challenge picker if triggered from TopBar
  useEffect(() => {
    if (challengeModalSignal > 0) {
      setShowChallenges(true);
    }
  }, [challengeModalSignal]);

  useEffect(() => {
    const state = location.state as { openChallenges?: boolean } | null;
    if (state?.openChallenges) {
      setShowChallenges(true);
      navigate(location.pathname, { replace: true, state: null });
    }
  }, [location.pathname, location.state, navigate]);

  const handleSelectChallenge = useCallback(
    (challenge: SqlChallenge) => {
      setActiveChallenge(challenge);
      setMode('ab');
      setQueryA(challenge.queryA);
      setQueryB(challenge.queryB);
      setBenchmark(null);
      setError(null);
      setShowHint(false);
      setSavedPermalink(null);
      setLoadedRunTitle(null);
      if (runId) {
        navigate('/sql-lab');
      }
    },
    [navigate, runId]
  );

  const handleRunBenchmark = useCallback(async () => {
    if (!queryA.trim()) {
      setError('Enter a SQL query in Query A before running a benchmark.');
      return;
    }
    setRunning(true);
    setError(null);
    setSavedPermalink(null);
    setLoadedRunTitle(null);

    try {
      const result = await api.runBenchmark({
        mode,
        queryA,
        queryB: mode === 'ab' ? queryB : undefined,
        iterations,
        plannerSettings,
      });
      setBenchmark(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark execution failed.');
    } finally {
      setRunning(false);
    }
  }, [iterations, mode, plannerSettings, queryA, queryB]);

  // Keyboard shortcut: Cmd/Ctrl + Enter runs benchmark
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (!running) {
          void handleRunBenchmark();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleRunBenchmark, running]);

  const handleToggleIndex = async (indexId: string, enabled: boolean) => {
    setTogglingIndexId(indexId);
    setError(null);
    try {
      const res = await api.toggleIndex(indexId, enabled);
      setIndexes(res.indexes);
      if (refreshHealth) {
        void refreshHealth();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to toggle index.');
    } finally {
      setTogglingIndexId(null);
    }
  };

  const handleResetIndexes = async () => {
    setResettingIndexes(true);
    setError(null);
    try {
      const updated = await api.resetIndexes();
      setIndexes(updated);
      if (refreshHealth) {
        void refreshHealth();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset indexes.');
    } finally {
      setResettingIndexes(false);
    }
  };

  const handleOpenHistory = async () => {
    setShowHistory(true);
    setLoadingRuns(true);
    try {
      const runs = await api.listRuns(20);
      setRecentRuns(runs);
    } catch {
      // Keep existing list on transient error
    } finally {
      setLoadingRuns(false);
    }
  };

  const handleSaveRun = async () => {
    if (!benchmark) return;
    setSavingRun(true);
    setError(null);
    try {
      const title =
        activeChallenge?.title ||
        (benchmark.mode === 'ab' ? 'Custom A/B Benchmark' : 'Custom Single Query');
      const saved = await api.saveRun({
        title,
        challengeId: activeChallenge?.id ?? null,
        result: benchmark,
      });
      setSavedPermalink(saved.sharePath);
      navigate(saved.sharePath, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save benchmark run.');
    } finally {
      setSavingRun(false);
    }
  };

  const handleCopyPermalink = async () => {
    if (!savedPermalink) return;
    const fullUrl = `${window.location.origin}${savedPermalink}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  };

  const activeIndexCount = indexes.filter((i) => i.enabled).length;

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 p-4 lg:p-6">
      {/* Header + Toolbar */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center dark:border-slate-800 dark:bg-[#111827]">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              SQL Performance Lab
            </h1>
            {activeChallenge && (
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-xs font-medium text-cyan-700 dark:text-cyan-300">
                {activeChallenge.title}
              </span>
            )}
            {loadedRunTitle && (
              <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2.5 py-0.5 text-xs font-medium text-indigo-700 dark:text-indigo-300">
                Saved Run: {loadedRunTitle}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {activeChallenge
              ? activeChallenge.scenario
              : 'Benchmark PostgreSQL queries side by side with real EXPLAIN (ANALYZE, BUFFERS) plans and allowlisted indexes.'}
          </p>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          {/* A/B vs Single toggle */}
          <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5 text-xs dark:border-slate-700 dark:bg-slate-900">
            <button
              type="button"
              onClick={() => setMode('ab')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'ab'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              A/B Diff
            </button>
            <button
              type="button"
              onClick={() => setMode('single')}
              className={`rounded-md px-2.5 py-1 font-medium transition ${
                mode === 'single'
                  ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white'
                  : 'text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'
              }`}
            >
              Single
            </button>
          </div>

          {/* Iterations selector */}
          <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">Runs:</span>
            {([1, 3, 5] as const).map((count) => (
              <button
                key={count}
                type="button"
                onClick={() => setIterations(count)}
                className={`rounded px-1.5 py-0.5 font-mono text-xs font-semibold transition ${
                  iterations === count
                    ? 'bg-cyan-500 text-white'
                    : 'text-slate-600 hover:bg-slate-200 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {count}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setShowChallenges(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <Sparkles className="h-3.5 w-3.5 text-cyan-500" />
            <span>Challenges</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenHistory()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <History className="h-3.5 w-3.5 text-indigo-500" />
            <span>History</span>
          </button>

          <button
            type="button"
            onClick={() => setShowIndexes((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-emerald-500" />
            <span>Indexes ({activeIndexCount})</span>
            {showIndexes ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleRunBenchmark()}
            disabled={running}
            className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:from-cyan-500 hover:to-indigo-500 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Play className="h-3.5 w-3.5 fill-current" />
            )}
            <span>{running ? 'Running...' : 'Run Benchmark'}</span>
          </button>
        </div>
      </div>

      {/* Challenge Hint & Target Strip */}
      {activeChallenge && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-cyan-500/20 bg-cyan-500/[0.04] px-4 py-2.5 text-xs dark:border-cyan-500/20 dark:bg-cyan-500/[0.06]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 dark:text-emerald-400">
              <Zap className="h-3.5 w-3.5" />
              Goal: {activeChallenge.targetSpeedup}
            </span>
            {activeChallenge.recommendedIndexes.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-slate-500 dark:text-slate-400">
                  Recommended indexes:
                </span>
                {activeChallenge.recommendedIndexes.map((idxId) => {
                  const status = indexes.find((i) => i.id === idxId);
                  const isOn = Boolean(status?.enabled);
                  return (
                    <button
                      key={idxId}
                      type="button"
                      disabled={togglingIndexId === idxId}
                      onClick={() => void handleToggleIndex(idxId, !isOn)}
                      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-mono text-[11px] font-medium transition ${
                        isOn
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-cyan-500/40 bg-white text-cyan-700 hover:bg-cyan-500/10 dark:bg-slate-900 dark:text-cyan-300'
                      }`}
                    >
                      {togglingIndexId === idxId ? (
                        <Loader2 className="h-3 w-3 animate-spin" />
                      ) : isOn ? (
                        <Check className="h-3 w-3" />
                      ) : null}
                      <span>{idxId}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowHint((h) => !h)}
            className="inline-flex items-center gap-1 text-xs font-medium text-cyan-700 hover:underline dark:text-cyan-300"
          >
            <Lightbulb className="h-3.5 w-3.5" />
            <span>{showHint ? 'Hide Hint' : 'Show Hint'}</span>
          </button>

          {showHint && (
            <p className="w-full border-t border-cyan-500/15 pt-2 text-xs text-slate-600 dark:text-slate-300">
              {activeChallenge.hint}
            </p>
          )}
        </div>
      )}

      {/* Collapsible Index Playground & Planner Switches */}
      {showIndexes && (
        <IndexPanel
          indexes={indexes}
          togglingIndexId={togglingIndexId}
          resettingIndexes={resettingIndexes}
          recommendedIndexIds={activeChallenge?.recommendedIndexes ?? []}
          onToggleIndex={(id, enabled) => void handleToggleIndex(id, enabled)}
          onResetIndexes={() => void handleResetIndexes()}
          plannerSettings={plannerSettings}
          onChangePlannerSettings={setPlannerSettings}
        />
      )}

      {/* SQL Editors */}
      <EditorPanel
        mode={mode}
        queryA={queryA}
        queryB={queryB}
        onChangeA={setQueryA}
        onChangeB={setQueryB}
        onSwapQueries={() => {
          setQueryA(queryB);
          setQueryB(queryA);
        }}
        hasActiveChallenge={Boolean(activeChallenge)}
        onResetQueries={
          activeChallenge
            ? () => {
                setQueryA(activeChallenge.queryA);
                setQueryB(activeChallenge.queryB);
              }
            : undefined
        }
      />

      {/* Error Banner */}
      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
          <div>
            <div className="font-semibold">Execution Blocked or Failed</div>
            <p className="mt-0.5">{error}</p>
          </div>
        </div>
      )}

      {/* Benchmark Results Section */}
      {benchmark && (
        <div className="space-y-5">
          {/* Speedup, Equivalence & Save Permalink Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex flex-wrap items-center gap-3">
              {benchmark.comparison && (
                <div
                  className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold ${
                    benchmark.comparison.winner === 'B'
                      ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                      : benchmark.comparison.winner === 'A'
                        ? 'border-rose-500/30 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  <Zap className="h-4 w-4" />
                  {benchmark.comparison.speedupFactor >= 1 ? (
                    <span>
                      {benchmark.comparison.speedupFactor.toFixed(2)}x faster (
                      {benchmark.comparison.percentChange.toFixed(1)}% time)
                    </span>
                  ) : (
                    <span>
                      {(1 / Math.max(benchmark.comparison.speedupFactor, 0.01)).toFixed(2)}
                      x slower (+
                      {Math.abs(benchmark.comparison.percentChange).toFixed(1)}% time)
                    </span>
                  )}
                </div>
              )}

              {benchmark.equivalence && (
                <div
                  title={benchmark.equivalence.reason}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                    benchmark.equivalence.matches
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : benchmark.equivalence.inconclusive
                        ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
                        : 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  {benchmark.equivalence.matches ? (
                    <CheckCircle2 className="h-4 w-4" />
                  ) : benchmark.equivalence.inconclusive ? (
                    <AlertCircle className="h-4 w-4" />
                  ) : (
                    <XCircle className="h-4 w-4" />
                  )}
                  <span>
                    {benchmark.equivalence.matches
                      ? 'Output Matches'
                      : benchmark.equivalence.inconclusive
                        ? 'Inconclusive (>5,000 unordered rows)'
                        : 'Output Differs'}
                  </span>
                  <span className="font-mono text-[11px] font-normal opacity-80">
                    ({benchmark.equivalence.rowCountA.toLocaleString('en-US')} vs{' '}
                    {benchmark.equivalence.rowCountB.toLocaleString('en-US')} rows)
                  </span>
                </div>
              )}

              {benchmark.comparison && benchmark.comparison.bufferReductionPct > 0 && (
                <span className="rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 font-mono text-xs font-medium text-cyan-700 dark:text-cyan-300">
                  -{benchmark.comparison.bufferReductionPct.toFixed(1)}% buffer blocks
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowSampleRows((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
              >
                <Table2 className="h-3.5 w-3.5" />
                <span>{showSampleRows ? 'Hide Sample' : 'Sample Output'}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowPrModal(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-cyan-500/30 bg-cyan-500/10 px-3 py-1.5 text-xs font-semibold text-cyan-700 transition hover:bg-cyan-500/20 dark:text-cyan-300"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Copy PR Markdown</span>
              </button>

              {savedPermalink ? (
                <button
                  type="button"
                  onClick={() => void handleCopyPermalink()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
                >
                  {copiedLink ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  <span>{copiedLink ? 'Permalink Copied' : 'Copy Permalink'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={savingRun}
                  onClick={() => void handleSaveRun()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-500/20 disabled:opacity-50 dark:text-indigo-300"
                >
                  {savingRun ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Bookmark className="h-3.5 w-3.5" />
                  )}
                  <span>Save & Share</span>
                </button>
              )}
            </div>
          </div>

          {benchmark.equivalence && !benchmark.equivalence.matches && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-200">
              <strong>Equivalence check failed:</strong> {benchmark.equivalence.reason}
            </div>
          )}

          {/* Metric Cards */}
          <div
            className={`grid gap-4 ${
              benchmark.queryB ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            <MetricCard
              label={benchmark.queryB ? 'Query A (Baseline)' : 'Query Execution'}
              accent="amber"
              metrics={benchmark.queryA}
            />
            {benchmark.queryB && (
              <MetricCard
                label="Query B (Optimized)"
                accent="emerald"
                metrics={benchmark.queryB}
              />
            )}
          </div>

          {/* Optional Sample Output Preview */}
          {showSampleRows && benchmark.queryA.sampleRows.length > 0 && (
            <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
              <div className="border-b border-slate-200 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-700 dark:border-slate-800 dark:bg-slate-900/70 dark:text-slate-200">
                Sample Output Preview (First {benchmark.queryA.sampleRows.length} rows from Query A)
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left font-mono text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50/70 text-[11px] text-slate-500 dark:border-slate-800 dark:bg-slate-900/40 dark:text-slate-400">
                    <tr>
                      {benchmark.queryA.columns.map((col) => (
                        <th key={col} className="whitespace-nowrap px-3 py-2 font-semibold">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {benchmark.queryA.sampleRows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        {benchmark.queryA.columns.map((col) => (
                          <td
                            key={col}
                            className="whitespace-nowrap px-3 py-1.5 text-slate-700 dark:text-slate-300"
                          >
                            {row[col] === null || row[col] === undefined
                              ? 'NULL'
                              : String(row[col])}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Plan Tree Diff + Bottleneck Insights */}
          <PlanTreeDiff
            planA={benchmark.queryA.plan}
            planB={benchmark.queryB?.plan ?? null}
          />
        </div>
      )}

      {/* Modals / Drawers */}
      <ChallengePicker
        open={showChallenges}
        challenges={challenges}
        activeChallengeId={activeChallenge?.id ?? null}
        onSelect={handleSelectChallenge}
        onClose={() => setShowChallenges(false)}
      />

      <RunHistory
        open={showHistory}
        runs={recentRuns}
        loading={loadingRuns}
        onSelectRun={(id) => navigate(`/sql-lab/run/${id}`)}
        onClose={() => setShowHistory(false)}
      />

      {benchmark && (
        <PrMarkdownModal
          open={showPrModal}
          onClose={() => setShowPrModal(false)}
          title={
            activeChallenge
              ? `SQL Benchmark: ${activeChallenge.title}`
              : 'PostgreSQL SQL Benchmark Diff'
          }
          labelA={benchmark.queryB ? 'Query A (Baseline)' : 'Query Execution'}
          labelB="Query B (Optimized)"
          planA={benchmark.queryA.plan}
          planB={benchmark.queryB?.plan ?? null}
          sqlA={benchmark.queryA.normalizedSql}
          sqlB={benchmark.queryB?.normalizedSql}
          iterationsNote={`${benchmark.iterations}x benchmark run(s)`}
          equivalenceNote={
            benchmark.equivalence
              ? benchmark.equivalence.matches
                ? `Output Matches (${benchmark.equivalence.rowCountA.toLocaleString('en-US')} rows)`
                : 'Output Differs'
              : undefined
          }
          sourceLabel="DataBench SQL Performance Lab"
        />
      )}
    </div>
  );
}
