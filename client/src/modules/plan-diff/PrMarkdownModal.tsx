import { useEffect, useMemo, useState } from 'react';
import { Check, Copy, FileText, X } from 'lucide-react';
import type { AnalyzedPlan } from './planAnalyzer';
import { generatePrMarkdown } from './markdownExporter';

interface PrMarkdownModalProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  labelA?: string;
  labelB?: string;
  planA: AnalyzedPlan;
  planB?: AnalyzedPlan | null;
  sqlA?: string;
  sqlB?: string;
  sourceLabel?: string;
  equivalenceNote?: string;
  iterationsNote?: string;
}

export function PrMarkdownModal({
  open,
  onClose,
  title,
  labelA,
  labelB,
  planA,
  planB = null,
  sqlA,
  sqlB,
  sourceLabel,
  equivalenceNote,
  iterationsNote,
}: PrMarkdownModalProps) {
  const hasSqlSnippets = Boolean(sqlA?.trim() || (planB && sqlB?.trim()));
  const [includeSql, setIncludeSql] = useState(hasSqlSnippets);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open) {
      setCopied(false);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const markdown = useMemo(
    () =>
      generatePrMarkdown({
        title,
        labelA,
        labelB,
        planA,
        planB,
        sqlA,
        sqlB,
        includeSql: hasSqlSnippets && includeSql,
        sourceLabel,
        equivalenceNote,
        iterationsNote,
      }),
    [
      title,
      labelA,
      labelB,
      planA,
      planB,
      sqlA,
      sqlB,
      hasSqlSnippets,
      includeSql,
      sourceLabel,
      equivalenceNote,
      iterationsNote,
    ]
  );

  if (!open) return null;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(markdown);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback for restricted clipboard environments
      const textarea = document.createElement('textarea');
      textarea.value = markdown;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="pr-markdown-modal-title"
      onClick={onClose}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-[#0f1623]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4 dark:border-slate-800">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-600 dark:text-cyan-400">
              <FileText className="h-4 w-4" />
            </div>
            <div>
              <h2
                id="pr-markdown-modal-title"
                className="text-sm font-bold text-slate-900 dark:text-white"
              >
                PR Markdown Summary
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Paste directly into GitHub Pull Requests, issues, or performance reviews.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close PR Markdown preview"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Options bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/80 px-5 py-2.5 text-xs dark:border-slate-800 dark:bg-slate-900/60">
          <label
            className={`inline-flex items-center gap-2 select-none ${
              hasSqlSnippets
                ? 'cursor-pointer text-slate-700 dark:text-slate-200'
                : 'cursor-not-allowed text-slate-400 dark:text-slate-500'
            }`}
          >
            <input
              type="checkbox"
              checked={hasSqlSnippets && includeSql}
              disabled={!hasSqlSnippets}
              onChange={(e) => setIncludeSql(e.target.checked)}
              className="h-3.5 w-3.5 rounded border-slate-300 text-cyan-600 focus:ring-cyan-500 dark:border-slate-600 dark:bg-slate-800"
            />
            <span>Include SQL snippets in collapsed &lt;details&gt; block</span>
          </label>
          {!hasSqlSnippets && (
            <span className="text-[11px] text-slate-400 dark:text-slate-500">
              Add optional SQL snippets to enable this option
            </span>
          )}
        </div>

        {/* Markdown Preview */}
        <div className="flex-1 overflow-auto p-5">
          <pre
            data-testid="pr-markdown-preview"
            className="overflow-x-auto whitespace-pre-wrap rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-xs leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-[#0b0f17] dark:text-slate-200"
          >
            {markdown}
          </pre>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50/70 px-5 py-3 dark:border-slate-800 dark:bg-slate-900/60">
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
            {markdown.split('\n').length} lines, {markdown.length} chars
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-600 to-indigo-600 px-4 py-1.5 text-xs font-semibold text-white shadow-sm transition hover:from-cyan-500 hover:to-indigo-500"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                <Copy className="h-3.5 w-3.5" />
              )}
              <span>{copied ? 'Copied!' : 'Copy Markdown'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
