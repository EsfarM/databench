import {
  analyzeExplainJson,
  type AnalyzedPlan,
  type RawExplainEnvelope,
  type RawExplainPlanNode,
} from './planAnalyzer';

export const RECOMMENDED_EXPLAIN_COMMAND = 'EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)';

export type DetectedInputFormat =
  | 'json-array'
  | 'json-object'
  | 'psql'
  | 'quoted-csv';

export type ParsePlanErrorCode =
  | 'EMPTY'
  | 'PLAIN_TEXT_EXPLAIN'
  | 'INVALID_JSON'
  | 'MISSING_PLAN_OBJECT';

export interface ParsedExplainSuccess {
  ok: true;
  plan: AnalyzedPlan;
  envelope: RawExplainEnvelope;
  detectedFormat: DetectedInputFormat;
  hasAnalyzeTiming: boolean;
  hasBuffers: boolean;
}

export interface ParsedExplainFailure {
  ok: false;
  errorCode: ParsePlanErrorCode;
  error: string;
  hintCommand?: string;
}

export type ParseExplainResult = ParsedExplainSuccess | ParsedExplainFailure;

const PLAIN_TEXT_EXPLAIN_PATTERNS: RegExp[] = [
  /\(cost=\d+(?:\.\d+)?\.\.\d+(?:\.\d+)?/i,
  /\(actual time=\d+(?:\.\d+)?\.\.\d+(?:\.\d+)?/i,
  /^\s*->\s+[A-Z][a-zA-Z ]+/m,
  /^\s*Planning Time:\s*\d+(?:\.\d+)?\s*ms/im,
  /^\s*Execution Time:\s*\d+(?:\.\d+)?\s*ms/im,
  /^\s*Buffers:\s*shared\s+(?:hit|read)=/im,
  /^\s*(?:Seq Scan|Index Scan|Index Only Scan|Bitmap Heap Scan|Hash Join|Nested Loop|Merge Join|Limit|Sort|Aggregate)\b/m,
];

function looksLikePlainTextExplain(input: string): boolean {
  const trimmed = input.trim();
  // If it clearly begins with JSON delimiters after stripping quotes/psql headers, don't misclassify yet
  let matchCount = 0;
  for (const pattern of PLAIN_TEXT_EXPLAIN_PATTERNS) {
    if (pattern.test(trimmed)) {
      matchCount += 1;
    }
  }
  // A cost= or actual time= clause alone is a definitive Postgres plain-text EXPLAIN signature
  if (
    /\(cost=\d+(?:\.\d+)?\.\.\d+(?:\.\d+)?/i.test(trimmed) ||
    /\(actual time=\d+(?:\.\d+)?\.\.\d+(?:\.\d+)?/i.test(trimmed)
  ) {
    return true;
  }
  return matchCount >= 2;
}

function stripMarkdownCodeFence(input: string): string {
  const trimmed = input.trim();
  const fenceMatch = trimmed.match(/^```(?:json|sql|text|psql)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i);
  return fenceMatch ? fenceMatch[1].trim() : trimmed;
}

/**
 * Cleans raw psql terminal output:
 * - Removes QUERY PLAN header rows and ---- divider lines
 * - Removes box/pipe table borders if copied from bordered mode
 * - Removes trailing '+' line continuation markers
 * - Removes '(1 row)' / 'Time: ... ms' footers
 */
function cleanPsqlOutput(input: string): { cleaned: string; modified: boolean } {
  const normalized = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const rawLines = normalized.split('\n');
  const outLines: string[] = [];
  let modified = false;

  for (const rawLine of rawLines) {
    let line = rawLine;
    const trimmed = line.trim();

    // Skip empty outer lines before JSON begins or after it ends
    if (trimmed === '') {
      continue;
    }

    // Skip psql QUERY PLAN header (optionally quoted or bordered)
    if (/^[\s|│"]*QUERY\s+PLAN[\s|│"]*$/i.test(trimmed)) {
      modified = true;
      continue;
    }

    // Skip horizontal divider lines (----, +---+, ════, ┌───┐, └───┘)
    if (/^[+\-=─═┌┐└┘├┤┬┴┼|│\s]+$/.test(trimmed) && /[-=─═]{3,}/.test(trimmed)) {
      modified = true;
      continue;
    }

    // Skip psql row count footer e.g. "(1 row)" or "(1 rows)"
    if (/^\(\d+\s+rows?\)$/i.test(trimmed)) {
      modified = true;
      continue;
    }

    // Skip psql \timing footer e.g. "Time: 12.345 ms"
    if (/^Time:\s*\d+(?:\.\d+)?\s*ms(?:\s*\(.*\))?$/i.test(trimmed)) {
      modified = true;
      continue;
    }

    // Skip expanded display header e.g. "-[ RECORD 1 ]-----"
    if (/^-\[\s*RECORD\s+\d+\s*\]-+$/i.test(trimmed)) {
      modified = true;
      continue;
    }

    // Strip expanded display column prefix "QUERY PLAN | ..."
    const expandedMatch = line.match(/^\s*QUERY\s+PLAN\s*[|│]\s?(.*)$/i);
    if (expandedMatch) {
      line = expandedMatch[1];
      modified = true;
    } else if (/^\s*[|│].*[|│]\s*$/.test(line)) {
      // Strip bordered table pipes "| ... |"
      line = line.replace(/^\s*[|│]\s?/, '').replace(/\s?[|│]\s*$/, '');
      modified = true;
    } else if (/^\s*[|│]\s?/.test(line)) {
      // Continuation lines in expanded display start with "           | "
      line = line.replace(/^\s*[|│]\s?/, '');
      modified = true;
    }

    // Strip psql trailing '+' line continuation marker
    if (/[ \t]*\+[ \t]*$/.test(line)) {
      line = line.replace(/[ \t]*\+[ \t]*$/, '');
      modified = true;
    }

    outLines.push(line);
  }

  return {
    cleaned: outLines.join('\n').trim(),
    modified,
  };
}

/**
 * Unwraps CSV / DBeaver / DataGrip / pgAdmin quoted JSON strings:
 * - Removes an optional CSV "QUERY PLAN" header line
 * - Unwraps outer double quotes and unescapes RFC-4180 doubled quotes ("")
 * - Unwraps outer single quotes when copied from SQL logs
 */
function unescapeQuotedCsvJson(input: string): { cleaned: string; modified: boolean } {
  const normalized = input.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  const lines = normalized.split('\n');
  let body = normalized;
  let modified = false;

  // Strip optional CSV header row like "QUERY PLAN" or QUERY PLAN
  if (lines.length >= 2 && /^"?QUERY\s+PLAN"?$/i.test(lines[0].trim())) {
    body = lines.slice(1).join('\n').trim();
    modified = true;
  }

  // Case 1: RFC-4180 CSV quoted string with doubled quotes: "[{""Plan"": ...}]"
  if (body.length >= 2 && body.startsWith('"') && body.endsWith('"')) {
    const inner = body.slice(1, -1);
    if (inner.includes('""')) {
      return {
        cleaned: inner.replace(/""/g, '"').trim(),
        modified: true,
      };
    }

    // Try standard JSON string literal unescape (e.g. "[{\"Plan\": ...}]")
    try {
      const parsedStr = JSON.parse(body) as unknown;
      if (typeof parsedStr === 'string') {
        return {
          cleaned: parsedStr.trim(),
          modified: true,
        };
      }
    } catch {
      // Fall through to other heuristics
    }
  }

  // Case 2: Single-quoted wrapper '[ {"Plan": ...} ]'
  if (body.length >= 2 && body.startsWith("'") && body.endsWith("'")) {
    const inner = body.slice(1, -1).replace(/''/g, "'").trim();
    if (inner.startsWith('[') || inner.startsWith('{')) {
      return {
        cleaned: inner,
        modified: true,
      };
    }
  }

  return { cleaned: body, modified };
}

const MAX_PLAN_DEPTH = 256;

function isPlanNode(value: unknown, depth = 0): value is RawExplainPlanNode {
  if (depth > MAX_PLAN_DEPTH) return false;
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const record = value as Record<string, unknown>;
  if (
    typeof record['Node Type'] !== 'string' ||
    record['Node Type'].trim().length === 0
  ) {
    return false;
  }

  if (record.Plans !== undefined) {
    if (!Array.isArray(record.Plans)) {
      return false;
    }
    for (const child of record.Plans) {
      if (!isPlanNode(child, depth + 1)) {
        return false;
      }
    }
  }

  if (record['Sort Key'] !== undefined) {
    if (
      !Array.isArray(record['Sort Key']) ||
      !record['Sort Key'].every((key) => typeof key === 'string')
    ) {
      return false;
    }
  }

  return true;
}

function extractEnvelope(parsed: unknown): {
  envelope: RawExplainEnvelope;
  wasArray: boolean;
} | null {
  if (Array.isArray(parsed)) {
    if (parsed.length === 0) return null;
    const first = parsed[0];
    if (
      typeof first === 'object' &&
      first !== null &&
      isPlanNode((first as Record<string, unknown>).Plan)
    ) {
      return {
        envelope: first as RawExplainEnvelope,
        wasArray: true,
      };
    }
    return null;
  }

  if (typeof parsed === 'object' && parsed !== null) {
    const record = parsed as Record<string, unknown>;
    if (isPlanNode(record.Plan)) {
      return {
        envelope: parsed as RawExplainEnvelope,
        wasArray: false,
      };
    }
    // Also tolerate pasting just the inner "Plan" node directly
    if (isPlanNode(record)) {
      return {
        envelope: { Plan: record },
        wasArray: false,
      };
    }
  }

  return null;
}

function detectNodeCapabilities(node: RawExplainPlanNode): {
  hasAnalyzeTiming: boolean;
  hasBuffers: boolean;
} {
  let hasAnalyzeTiming =
    typeof node['Actual Total Time'] === 'number' ||
    typeof node['Actual Rows'] === 'number';
  let hasBuffers =
    typeof node['Shared Hit Blocks'] === 'number' ||
    typeof node['Shared Read Blocks'] === 'number' ||
    typeof node['Temp Read Blocks'] === 'number' ||
    typeof node['Temp Written Blocks'] === 'number';

  for (const child of node.Plans ?? []) {
    const childCaps = detectNodeCapabilities(child);
    hasAnalyzeTiming = hasAnalyzeTiming || childCaps.hasAnalyzeTiming;
    hasBuffers = hasBuffers || childCaps.hasBuffers;
  }

  return { hasAnalyzeTiming, hasBuffers };
}

function tryJsonParse(text: string): { ok: true; value: unknown } | { ok: false; error: string } {
  try {
    let value: unknown = JSON.parse(text);
    // Unwrap double-encoded JSON strings transparently
    if (typeof value === 'string') {
      const inner = value.trim();
      if (inner.startsWith('[') || inner.startsWith('{')) {
        value = JSON.parse(inner);
      }
    }
    return { ok: true, value };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Invalid JSON syntax.',
    };
  }
}

export function parseExplainPlanInput(rawInput: string): ParseExplainResult {
  try {
    return parseExplainPlanInputInternal(rawInput);
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Malformed execution plan structure.';
    return {
      ok: false,
      errorCode: 'MISSING_PLAN_OBJECT',
      error: `Could not analyze execution plan structure (${detail}). Copy the full output of EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON).`,
      hintCommand: RECOMMENDED_EXPLAIN_COMMAND,
    };
  }
}

function parseExplainPlanInputInternal(rawInput: string): ParseExplainResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      errorCode: 'EMPTY',
      error: 'Paste a PostgreSQL EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) plan to inspect.',
      hintCommand: RECOMMENDED_EXPLAIN_COMMAND,
    };
  }

  const unfenced = stripMarkdownCodeFence(trimmed);

  // Attempt 1: Direct JSON parse (handles standard Postgres array, single object, and JSON-stringified payloads)
  const direct = tryJsonParse(unfenced);
  if (direct.ok) {
    const extracted = extractEnvelope(direct.value);
    if (extracted) {
      const wasStringWrapped = unfenced.startsWith('"') && unfenced.endsWith('"');
      const detectedFormat: DetectedInputFormat = wasStringWrapped
        ? 'quoted-csv'
        : extracted.wasArray
          ? 'json-array'
          : 'json-object';
      return buildSuccess(extracted.envelope, detectedFormat);
    }
    return {
      ok: false,
      errorCode: 'MISSING_PLAN_OBJECT',
      error:
        'Valid JSON was parsed, but it does not contain a PostgreSQL "Plan" object with a "Node Type". Copy the full output of EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON).',
      hintCommand: RECOMMENDED_EXPLAIN_COMMAND,
    };
  }

  // Attempt 2: CSV / DBeaver / DataGrip / pgAdmin quoted JSON string
  const csvResult = unescapeQuotedCsvJson(unfenced);
  if (csvResult.modified) {
    const parsedCsv = tryJsonParse(csvResult.cleaned);
    if (parsedCsv.ok) {
      const extracted = extractEnvelope(parsedCsv.value);
      if (extracted) {
        return buildSuccess(extracted.envelope, 'quoted-csv');
      }
    }
  }

  // Attempt 3: Raw psql terminal output (headers, dividers, '+' continuations, '(1 row)')
  const psqlResult = cleanPsqlOutput(unfenced);
  if (psqlResult.modified || psqlResult.cleaned !== unfenced) {
    const parsedPsql = tryJsonParse(psqlResult.cleaned);
    if (parsedPsql.ok) {
      const extracted = extractEnvelope(parsedPsql.value);
      if (extracted) {
        return buildSuccess(extracted.envelope, 'psql');
      }
    }

    // Attempt 3b: psql output that also contained a CSV/quoted cell
    const psqlThenCsv = unescapeQuotedCsvJson(psqlResult.cleaned);
    if (psqlThenCsv.modified) {
      const parsedBoth = tryJsonParse(psqlThenCsv.cleaned);
      if (parsedBoth.ok) {
        const extracted = extractEnvelope(parsedBoth.value);
        if (extracted) {
          return buildSuccess(extracted.envelope, 'quoted-csv');
        }
      }
    }
  }

  // Detect plain-text EXPLAIN so we can show a clear actionable guide + 1-click copy helper
  if (looksLikePlainTextExplain(unfenced)) {
    return {
      ok: false,
      errorCode: 'PLAIN_TEXT_EXPLAIN',
      error:
        'This looks like plain-text EXPLAIN output instead of JSON. Re-run your query with EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) and paste the result here.',
      hintCommand: RECOMMENDED_EXPLAIN_COMMAND,
    };
  }

  return {
    ok: false,
    errorCode: 'INVALID_JSON',
    error: `Could not parse execution plan JSON (${direct.error}). Paste the full output of EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON).`,
    hintCommand: RECOMMENDED_EXPLAIN_COMMAND,
  };
}

function buildSuccess(
  envelope: RawExplainEnvelope,
  detectedFormat: DetectedInputFormat
): ParseExplainResult {
  try {
    const plan = analyzeExplainJson(envelope);
    const nodeCaps = detectNodeCapabilities(envelope.Plan);
    const hasAnalyzeTiming =
      typeof envelope['Execution Time'] === 'number' || nodeCaps.hasAnalyzeTiming;

    return {
      ok: true,
      plan,
      envelope,
      detectedFormat,
      hasAnalyzeTiming,
      hasBuffers: nodeCaps.hasBuffers,
    };
  } catch (err) {
    const detail = err instanceof Error ? err.message : 'Malformed execution plan node.';
    return {
      ok: false,
      errorCode: 'MISSING_PLAN_OBJECT',
      error: `Valid JSON was parsed, but its execution plan tree is malformed (${detail}). Copy the full output of EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON).`,
      hintCommand: RECOMMENDED_EXPLAIN_COMMAND,
    };
  }
}
