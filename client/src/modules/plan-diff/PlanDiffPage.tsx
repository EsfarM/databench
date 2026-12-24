import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  FileText,
  Info,
  Layers,
  ShieldCheck,
  Sparkles,
  Trash2,
  Zap,
} from 'lucide-react';
import { PlanTreeDiff } from '../sql-lab/PlanTreeDiff';
import { computePlanDiffSummary } from './planDiffMetrics';
import {
  parseExplainPlanInput,
  RECOMMENDED_EXPLAIN_COMMAND,
  type DetectedInputFormat,
  type ParseExplainResult,
} from './planInputParser';
import { PrMarkdownModal } from './PrMarkdownModal';
import { SAMPLE_PLAN_PAIRS, type SamplePlanPair } from './samplePlans';

function formatDetectedBadge(format: DetectedInputFormat): string {
  switch (format) {
    case 'psql':
      return 'Auto-cleaned psql';
    case 'quoted-csv':
      return 'Unescaped CSV / IDE';
    case 'json-object':
      return 'JSON Object';
    case 'json-array':
    default:
      return 'JSON Array';
  }
}

interface PlanInputPaneProps {
  slot: 'A' | 'B';
  accent: 'amber' | 'emerald';
  label: string;
  labelPlaceholder: string;
  rawText: string;
  parseResult: ParseExplainResult | null;
  onLabelChange: (val: string) => void;
  onTextChange: (val: string) => void;
  onClear: () => void;
  onCopyExplainCommand: () => void;
  copiedCommand: boolean;
}

function PlanInputPane({
  slot,
  accent,
  label,
  labelPlaceholder,
  rawText,
  parseResult,
  onLabelChange,
  onTextChange,
  onClear,
  onCopyExplainCommand,
  copiedCommand,
}: PlanInputPaneProps) {
  const isParsed = parseResult?.ok === true;
  const hasError = parseResult !== null && !parseResult.ok && rawText.trim().length > 0;

  return (
    <div className="flex flex-col overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
      {/* Pane header with custom label input */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-3.5 py-2.5 dark:border-slate-800 dark:bg-slate-900/70">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold ${
              accent === 'amber'
                ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
            }`}
          >
            {slot}
          </span>
          <input
            type="text"
            value={label}
            onChange={(e) => onLabelChange(e.target.value)}
            placeholder={labelPlaceholder}
            aria-label={`Plan ${slot} custom label`}
            className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1.5 py-0.5 text-xs font-semibold text-slate-800 placeholder:text-slate-400 hover:border-slate-200 focus:border-cyan-500 focus:bg-white focus:outline-none dark:text-slate-100 dark:hover:border-slate-700 dark:focus:bg-slate-900"
          />
        </div>

        <div className="flex items-center gap-2">
          {isParsed && (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
              {formatDetectedBadge(parseResult.detectedFormat)}
            </span>
          )}
          {rawText.length > 0 && (
            <button
              type="button"
              onClick={onClear}
              title={`Clear Plan ${slot}`}
              className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-slate-500 transition hover:bg-slate-200/70 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
            >
              <Trash2 className="h-3 w-3" />
              <span>Clear</span>
            </button>
          )}
        </div>
      </div>

      {/* Textarea */}
      <textarea
        value={rawText}
        onChange={(e) => onTextChange(e.target.value)}
        placeholder={`Paste EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) output for Plan ${slot}...\n\nSupports standard JSON arrays, raw psql terminal output (with QUERY PLAN headers and '+' continuations), and DBeaver / DataGrip / pgAdmin quoted CSV exports.`}
        aria-label={`Plan ${slot} EXPLAIN JSON input`}
        spellCheck={false}
        rows={9}
        className="w-full resize-y bg-white p-3.5 font-mono text-xs leading-relaxed text-slate-800 placeholder:text-slate-400 focus:outline-none dark:bg-[#0d1320] dark:text-slate-200 dark:placeholder:text-slate-500"
      />

      {/* Non-blocking tips when ANALYZE or BUFFERS was omitted */}
      {isParsed && (!parseResult.hasAnalyzeTiming || !parseResult.hasBuffers) && (
        <div className="flex items-start gap-2 border-t border-cyan-500/20 bg-cyan-500/5 px-3.5 py-2 text-[11px] text-cyan-800 dark:text-cyan-200">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-500" />
          <span>
            {!parseResult.hasAnalyzeTiming
              ? 'Parsed without ANALYZE timings (showing planner estimates only). Include ANALYZE and BUFFERS for real execution times.'
              : 'Buffer stats were not included in this plan. Add BUFFERS to EXPLAIN for shared hit/read analysis.'}
          </span>
        </div>
      )}

      {/* Inline Validation Error Banner */}
      {hasError && (
        <div
          role="alert"
          className="border-t border-rose-500/25 bg-rose-500/10 px-3.5 py-3 text-xs text-rose-800 dark:text-rose-200"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-500" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="leading-relaxed">{parseResult.error}</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="rounded border border-rose-500/25 bg-white/70 px-2 py-0.5 font-mono text-[11px] text-rose-900 dark:bg-slate-900/80 dark:text-rose-200">
                  {RECOMMENDED_EXPLAIN_COMMAND}
                </code>
                <button
                  type="button"
                  onClick={onCopyExplainCommand}
                  className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-white px-2.5 py-1 text-[11px] font-semibold text-rose-700 transition hover:bg-rose-50 dark:bg-slate-900 dark:text-rose-200 dark:hover:bg-slate-800"
                >
                  {copiedCommand ? (
                    <Check className="h-3 w-3 text-emerald-500" />
                  ) : (
                    <Copy className="h-3 w-3" />
                  )}
                  <span>
                    {copiedCommand ? 'Command Copied' : 'Copy EXPLAIN Command'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export function PlanDiffPage() {
  const initialSample = SAMPLE_PLAN_PAIRS[0];

  const [mode, setMode] = useState<'ab' | 'single'>('ab');
  const [activeSampleId, setActiveSampleId] = useState<string | null>(initialSample.id);
  const [labelA, setLabelA] = useState(initialSample.labelA);
  const [labelB, setLabelB] = useState(initialSample.labelB);
  const [rawPlanA, setRawPlanA] = useState(initialSample.planAJson);
  const [rawPlanB, setRawPlanB] = useState(initialSample.planBJson);
  const [sqlA, setSqlA] = useState(initialSample.sqlA);
  const [sqlB, setSqlB] = useState(initialSample.sqlB);

  const [showInputs, setShowInputs] = useState(true);
  const [showSqlNotes, setShowSqlNotes] = useState(false);
  const [showPrModal, setShowPrModal] = useState(false);
  const [copiedCommand, setCopiedCommand] = useState(false);

  const parsedA = useMemo(
    () => (rawPlanA.trim() ? parseExplainPlanInput(rawPlanA) : null),
    [rawPlanA]
  );

  const parsedB = useMemo(
    () => (mode === 'ab' && rawPlanB.trim() ? parseExplainPlanInput(rawPlanB) : null),
    [mode, rawPlanB]
  );

  const validPlanA = parsedA?.ok ? parsedA.plan : null;
  const validPlanB = mode === 'ab' && parsedB?.ok ? parsedB.plan : null;

  const diffSummary = useMemo(() => {
    if (!validPlanA || !validPlanB) return null;
    return computePlanDiffSummary(validPlanA, validPlanB);
  }, [validPlanA, validPlanB]);

  const handleLoadSample = (sample: SamplePlanPair) => {
    setMode('ab');
    setActiveSampleId(sample.id);
    setLabelA(sample.labelA);
    setLabelB(sample.labelB);
    setRawPlanA(sample.planAJson);
    setRawPlanB(sample.planBJson);
    setSqlA(sample.sqlA);
    setSqlB(sample.sqlB);
  };

  const handleClearAll = () => {
    setActiveSampleId(null);
    setRawPlanA('');
    setRawPlanB('');
    setSqlA('');
    setSqlB('');
    setLabelA('Before (main)');
    setLabelB('After (optimized)');
  };

  const handleSwapPlans = () => {
    setActiveSampleId(null);
    setLabelA(labelB);
    setLabelB(labelA);
    setRawPlanA(rawPlanB);
    setRawPlanB(rawPlanA);
    setSqlA(sqlB);
    setSqlB(sqlA);
  };

  const handleCopyExplainCommand = async () => {
    try {
      await navigator.clipboard.writeText(RECOMMENDED_EXPLAIN_COMMAND);
    } catch {
      // Ignore if clipboard is unavailable
    }
    setCopiedCommand(true);
    setTimeout(() => setCopiedCommand(false), 2000);
  };

  const effectiveLabelA = labelA.trim() || (mode === 'ab' ? 'Baseline' : 'Execution Plan');
  const effectiveLabelB = labelB.trim() || 'Optimized';

  return (
    <div className="mx-auto max-w-[1600px] space-y-5 p-4 lg:p-6">
      {/* Header + Privacy Badge + Toolbar */}
      <div className="flex flex-col justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:flex-row lg:items-center dark:border-slate-800 dark:bg-[#111827]">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Plan Diff
            </h1>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
              <ShieldCheck className="h-3.5 w-3.5" />
              <span>100% Local in Browser - No plan data leaves your device</span>
            </span>
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Paste PostgreSQL <code className="font-mono text-[11px]">EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)</code> outputs from psql, DBeaver, DataGrip, or pgAdmin for instant visual diffing and GitHub PR Markdown summaries.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* A/B Diff vs Single Inspect Mode */}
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
              Single Plan
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleCopyExplainCommand()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            {copiedCommand ? (
              <Check className="h-3.5 w-3.5 text-emerald-500" />
            ) : (
              <Copy className="h-3.5 w-3.5 text-cyan-500" />
            )}
            <span>{copiedCommand ? 'EXPLAIN Copied' : 'Copy EXPLAIN Command'}</span>
          </button>

          {validPlanA && (
            <button
              type="button"
              onClick={() => setShowPrModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:from-cyan-500 hover:to-indigo-500"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Copy PR Markdown</span>
            </button>
          )}
        </div>
      </div>

      {/* Load Sample Plans Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-200">
            <Sparkles className="h-3.5 w-3.5 text-cyan-500" />
            <span>Load Sample Plans:</span>
          </span>
          {SAMPLE_PLAN_PAIRS.map((sample) => {
            const isActive = activeSampleId === sample.id;
            return (
              <button
                key={sample.id}
                type="button"
                onClick={() => handleLoadSample(sample)}
                title={sample.summary}
                className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                  isActive
                    ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'
                    : 'border-slate-200 bg-slate-50 text-slate-600 hover:border-slate-300 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800'
                }`}
              >
                {sample.name}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {mode === 'ab' && (
            <button
              type="button"
              onClick={handleSwapPlans}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <ArrowLeftRight className="h-3 w-3" />
              <span>Swap A/B</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleClearAll}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <Trash2 className="h-3 w-3" />
            <span>Clear</span>
          </button>
          <button
            type="button"
            onClick={() => setShowInputs((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <span>{showInputs ? 'Hide Inputs' : 'Edit Inputs'}</span>
            {showInputs ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        </div>
      </div>

      {/* Paste Inputs + Optional SQL Snippets */}
      {showInputs && (
        <div className="space-y-3">
          <div
            className={`grid gap-4 ${
              mode === 'ab' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
            }`}
          >
            <PlanInputPane
              slot="A"
              accent="amber"
              label={labelA}
              labelPlaceholder="Before (main)"
              rawText={rawPlanA}
              parseResult={parsedA}
              onLabelChange={setLabelA}
              onTextChange={(val) => {
                setActiveSampleId(null);
                setRawPlanA(val);
              }}
              onClear={() => {
                setActiveSampleId(null);
                setRawPlanA('');
              }}
              onCopyExplainCommand={() => void handleCopyExplainCommand()}
              copiedCommand={copiedCommand}
            />
            {mode === 'ab' && (
              <PlanInputPane
                slot="B"
                accent="emerald"
                label={labelB}
                labelPlaceholder="After (composite index)"
                rawText={rawPlanB}
                parseResult={parsedB}
                onLabelChange={setLabelB}
                onTextChange={(val) => {
                  setActiveSampleId(null);
                  setRawPlanB(val);
                }}
                onClear={() => {
                  setActiveSampleId(null);
                  setRawPlanB('');
                }}
                onCopyExplainCommand={() => void handleCopyExplainCommand()}
                copiedCommand={copiedCommand}
              />
            )}
          </div>

          {/* Optional Collapsible SQL Snippets for PR Export Context */}
          <div className="overflow-hidden rounded-xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-[#111827]">
            <button
              type="button"
              onClick={() => setShowSqlNotes((v) => !v)}
              className="flex w-full items-center justify-between px-4 py-2.5 text-left text-xs font-medium text-slate-600 transition hover:bg-slate-50 dark:text-slate-300 dark:hover:bg-slate-900/60"
            >
              <span className="inline-flex items-center gap-2">
                <Code2 className="h-3.5 w-3.5 text-indigo-500" />
                <span>Optional SQL Snippets (for PR Markdown context)</span>
                {(sqlA.trim() || (mode === 'ab' && sqlB.trim())) && (
                  <span className="rounded-full bg-indigo-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-indigo-700 dark:text-indigo-300">
                    Attached
                  </span>
                )}
              </span>
              {showSqlNotes ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>

            {showSqlNotes && (
              <div
                className={`grid gap-4 border-t border-slate-200 p-4 dark:border-slate-800 ${
                  mode === 'ab' ? 'grid-cols-1 lg:grid-cols-2' : 'grid-cols-1'
                }`}
              >
                <div>
                  <label className="mb-1.5 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    SQL Note - {effectiveLabelA}
                  </label>
                  <textarea
                    value={sqlA}
                    onChange={(e) => setSqlA(e.target.value)}
                    placeholder="Optional baseline SQL query to include in PR Markdown <details>..."
                    rows={4}
                    spellCheck={false}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800 focus:border-cyan-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#0b0f17] dark:text-slate-200"
                  />
                </div>
                {mode === 'ab' && (
                  <div>
                    <label className="mb-1.5 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      SQL Note - {effectiveLabelB}
                    </label>
                    <textarea
                      value={sqlB}
                      onChange={(e) => setSqlB(e.target.value)}
                      placeholder="Optional optimized SQL query or index DDL to include in PR Markdown <details>..."
                      rows={4}
                      spellCheck={false}
                      className="w-full rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-xs text-slate-800 focus:border-cyan-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-[#0b0f17] dark:text-slate-200"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* A/B Diff Summary Strip */}
      {diffSummary && (
        <div className="space-y-4">
          {/* Headline banner */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-sm dark:border-slate-800 dark:bg-[#111827]">
            <div className="flex flex-wrap items-center gap-2.5">
              <div
                className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 font-mono text-sm font-bold ${
                  diffSummary.winner === 'B'
                    ? 'border-emerald-500/35 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : diffSummary.winner === 'A'
                      ? 'border-rose-500/35 bg-rose-500/15 text-rose-700 dark:text-rose-300'
                      : 'border-slate-300 bg-slate-100 text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300'
                }`}
              >
                {diffSummary.winner === 'B' ? (
                  <ArrowDownRight className="h-4 w-4" />
                ) : diffSummary.winner === 'A' ? (
                  <ArrowUpRight className="h-4 w-4" />
                ) : (
                  <Zap className="h-4 w-4" />
                )}
                {diffSummary.winner === 'B' ? (
                  <span>
                    {diffSummary.speedupFactor.toFixed(2)}x faster (
                    {diffSummary.executionPercentChange.toFixed(1)}% time)
                  </span>
                ) : diffSummary.winner === 'A' ? (
                  <span>
                    {(1 / Math.max(diffSummary.speedupFactor, 0.01)).toFixed(2)}x slower (+
                    {Math.abs(diffSummary.executionPercentChange).toFixed(1)}% time)
                  </span>
                ) : (
                  <span>No significant execution time delta</span>
                )}
              </div>

              {diffSummary.totalBuffersDelta < 0 && (
                <span className="rounded-lg border border-cyan-500/25 bg-cyan-500/10 px-2.5 py-1 font-mono text-xs font-medium text-cyan-700 dark:text-cyan-300">
                  {diffSummary.totalBuffersPercentChange.toFixed(1)}% total buffer blocks
                </span>
              )}
              {diffSummary.totalBuffersDelta > 0 && (
                <span className="rounded-lg border border-rose-500/25 bg-rose-500/10 px-2.5 py-1 font-mono text-xs font-medium text-rose-700 dark:text-rose-300">
                  +{diffSummary.totalBuffersPercentChange.toFixed(1)}% total buffer blocks
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={() => setShowPrModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/35 bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-500/20 dark:text-indigo-300"
            >
              <FileText className="h-3.5 w-3.5" />
              <span>Preview & Copy PR Markdown</span>
            </button>
          </div>

          {/* 4-Card Diff Metrics Grid */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
            {/* Execution Time Delta */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Execution Time Delta
              </div>
              <div className="mt-2 flex items-baseline gap-2 font-mono">
                <span
                  className={`text-xl font-bold ${
                    diffSummary.executionDeltaMs < 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : diffSummary.executionDeltaMs > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {diffSummary.executionDeltaMs > 0 ? '+' : ''}
                  {diffSummary.executionDeltaMs.toFixed(2)} ms
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  ({diffSummary.executionPercentChange > 0 ? '+' : ''}
                  {diffSummary.executionPercentChange.toFixed(1)}%)
                </span>
              </div>
              <div className="mt-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {diffSummary.executionTimeAMs.toFixed(2)} ms -&gt;{' '}
                <strong className="text-slate-800 dark:text-slate-100">
                  {diffSummary.executionTimeBMs.toFixed(2)} ms
                </strong>
              </div>
            </div>

            {/* Planning Time Delta */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Planning Time Delta
              </div>
              <div className="mt-2 flex items-baseline gap-2 font-mono">
                <span
                  className={`text-xl font-bold ${
                    diffSummary.planningDeltaMs <= 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {diffSummary.planningDeltaMs > 0 ? '+' : ''}
                  {diffSummary.planningDeltaMs.toFixed(2)} ms
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  ({diffSummary.planningPercentChange > 0 ? '+' : ''}
                  {diffSummary.planningPercentChange.toFixed(1)}%)
                </span>
              </div>
              <div className="mt-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {diffSummary.planningTimeAMs.toFixed(2)} ms -&gt;{' '}
                <strong className="text-slate-800 dark:text-slate-100">
                  {diffSummary.planningTimeBMs.toFixed(2)} ms
                </strong>
              </div>
            </div>

            {/* Shared Buffers Delta */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Shared Buffers Delta
              </div>
              <div className="mt-2 flex items-baseline gap-2 font-mono">
                <span
                  className={`text-xl font-bold ${
                    diffSummary.totalBuffersDelta < 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : diffSummary.totalBuffersDelta > 0
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-slate-800 dark:text-slate-100'
                  }`}
                >
                  {diffSummary.totalBuffersDelta > 0 ? '+' : ''}
                  {diffSummary.totalBuffersDelta.toLocaleString('en-US')}
                </span>
                <span className="text-xs text-slate-500 dark:text-slate-400">blocks</span>
              </div>
              <div className="mt-2 space-y-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                <div>
                  hit {diffSummary.sharedHitA.toLocaleString('en-US')} -&gt;{' '}
                  {diffSummary.sharedHitB.toLocaleString('en-US')} | read{' '}
                  {diffSummary.sharedReadA.toLocaleString('en-US')} -&gt;{' '}
                  {diffSummary.sharedReadB.toLocaleString('en-US')}
                </div>
                <div>
                  cache hit: {diffSummary.cacheHitRatioA.toFixed(1)}% -&gt;{' '}
                  <strong className="text-slate-800 dark:text-slate-100">
                    {diffSummary.cacheHitRatioB.toFixed(1)}%
                  </strong>
                </div>
              </div>
            </div>

            {/* Scan & Spill Transitions */}
            <div className="rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-[#111827]">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Scan & Spill Transitions
              </div>
              {diffSummary.transitions.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  No major scan, join, or disk-spill transitions detected.
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {diffSummary.transitions.map((tr, idx) => (
                    <span
                      key={`${tr.label}-${idx}`}
                      title={tr.detail}
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                        tr.kind === 'improved'
                          ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                          : tr.kind === 'regressed'
                            ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                            : 'border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                      }`}
                    >
                      {tr.label}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Single Plan Inspect Summary Strip */}
      {mode === 'single' && validPlanA && (
        <div className="grid grid-cols-2 gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:grid-cols-4 dark:border-slate-800 dark:bg-[#111827]">
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Execution Time
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-white">
              {validPlanA.executionTimeMs.toFixed(2)} ms
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Planning Time
            </div>
            <div className="mt-1 font-mono text-xl font-bold text-slate-900 dark:text-white">
              {validPlanA.planningTimeMs.toFixed(2)} ms
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Shared Buffers (Hit / Read)
            </div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-white">
              {validPlanA.totalSharedHitBlocks.toLocaleString('en-US')} /{' '}
              {validPlanA.totalSharedReadBlocks.toLocaleString('en-US')}
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {validPlanA.cacheHitRatio.toFixed(1)}% cache hit
            </div>
          </div>
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
              Rows / Plan Nodes
            </div>
            <div className="mt-1 font-mono text-base font-bold text-slate-900 dark:text-white">
              {validPlanA.actualRows.toLocaleString('en-US')} rows
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              {validPlanA.nodeCount} nodes ({validPlanA.root.nodeType})
            </div>
          </div>
        </div>
      )}

      {/* Visual Plan Tree & Bottleneck Insights */}
      {validPlanA ? (
        <PlanTreeDiff
          planA={validPlanA}
          planB={validPlanB}
          labelA={effectiveLabelA}
          labelB={effectiveLabelB}
        />
      ) : (
        <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-300 bg-white/70 px-6 py-12 text-center dark:border-slate-700 dark:bg-[#111827]/60">
          <Layers className="h-8 w-8 text-slate-400 dark:text-slate-500" />
          <h2 className="mt-3 text-sm font-semibold text-slate-800 dark:text-slate-100">
            Paste a PostgreSQL EXPLAIN JSON Plan to Begin
          </h2>
          <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
            Everything runs 100% locally in your browser with zero network requests. Load a sample above or paste output from{' '}
            <code className="font-mono">{RECOMMENDED_EXPLAIN_COMMAND}</code>.
          </p>
        </div>
      )}

      {/* PR Markdown Preview & Copy Modal */}
      {validPlanA && (
        <PrMarkdownModal
          open={showPrModal}
          onClose={() => setShowPrModal(false)}
          title={
            validPlanB
              ? 'PostgreSQL Execution Plan Diff'
              : 'PostgreSQL Execution Plan Analysis'
          }
          labelA={effectiveLabelA}
          labelB={effectiveLabelB}
          planA={validPlanA}
          planB={validPlanB}
          sqlA={sqlA}
          sqlB={mode === 'ab' ? sqlB : undefined}
          sourceLabel="DataBench Plan Diff (100% local in browser)"
        />
      )}
    </div>
  );
}
