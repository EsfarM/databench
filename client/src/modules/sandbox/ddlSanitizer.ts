export interface SanitizeDdlResult {
  sanitizedSql: string;
  removedCount: number;
  removedCategories: string[];
  warnings: string[];
}

interface SqlToken {
  type: 'code' | 'single_quote' | 'double_quote' | 'dollar_quote' | 'line_comment' | 'block_comment';
  value: string;
}

/**
 * Tokenize PostgreSQL SQL while preserving comments, quoted identifiers,
 * single-quoted strings, and dollar-quoted blocks verbatim.
 */
function tokenizeSql(input: string): SqlToken[] {
  const tokens: SqlToken[] = [];
  let i = 0;
  const len = input.length;
  let codeBuf = '';

  const flushCode = () => {
    if (codeBuf.length > 0) {
      tokens.push({ type: 'code', value: codeBuf });
      codeBuf = '';
    }
  };

  while (i < len) {
    const ch = input[i];
    const next = i + 1 < len ? input[i + 1] : '';

    // Line comment: -- ... \n
    if (ch === '-' && next === '-') {
      flushCode();
      const start = i;
      i += 2;
      while (i < len && input[i] !== '\n') {
        i += 1;
      }
      if (i < len && input[i] === '\n') {
        i += 1;
      }
      tokens.push({ type: 'line_comment', value: input.slice(start, i) });
      continue;
    }

    // Block comment: /* ... */ (PostgreSQL supports nested block comments)
    if (ch === '/' && next === '*') {
      flushCode();
      const start = i;
      i += 2;
      let depth = 1;
      while (i < len && depth > 0) {
        if (input[i] === '/' && input[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (input[i] === '*' && input[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      tokens.push({ type: 'block_comment', value: input.slice(start, i) });
      continue;
    }

    // Single-quoted string literal (handles '' escapes)
    if (ch === "'") {
      flushCode();
      const start = i;
      i += 1;
      while (i < len) {
        if (input[i] === "'") {
          if (input[i + 1] === "'") {
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          i += 1;
        }
      }
      tokens.push({ type: 'single_quote', value: input.slice(start, i) });
      continue;
    }

    // Double-quoted identifier (handles "" escapes)
    if (ch === '"') {
      flushCode();
      const start = i;
      i += 1;
      while (i < len) {
        if (input[i] === '"') {
          if (input[i + 1] === '"') {
            i += 2;
          } else {
            i += 1;
            break;
          }
        } else {
          i += 1;
        }
      }
      tokens.push({ type: 'double_quote', value: input.slice(start, i) });
      continue;
    }

    // Dollar-quoted string: $tag$ ... $tag$
    if (ch === '$') {
      const tagMatch = input.slice(i).match(/^\$[A-Za-z_0-9]*\$/);
      if (tagMatch) {
        flushCode();
        const tag = tagMatch[0];
        const start = i;
        i += tag.length;
        const endIdx = input.indexOf(tag, i);
        if (endIdx !== -1) {
          i = endIdx + tag.length;
        } else {
          i = len;
        }
        tokens.push({ type: 'dollar_quote', value: input.slice(start, i) });
        continue;
      }
    }

    codeBuf += ch;
    i += 1;
  }

  flushCode();
  return tokens;
}

/**
 * Split tokenized SQL into individual statements delimited by top-level semicolons.
 */
function splitStatements(sql: string): SqlToken[][] {
  const tokens = tokenizeSql(sql);
  const statements: SqlToken[][] = [];
  let current: SqlToken[] = [];

  for (const token of tokens) {
    if (token.type !== 'code') {
      current.push(token);
      continue;
    }

    const parts = token.value.split(';');
    for (let idx = 0; idx < parts.length; idx += 1) {
      const part = parts[idx];
      if (part.length > 0) {
        current.push({ type: 'code', value: part });
      }
      if (idx < parts.length - 1) {
        // Semicolon boundary
        current.push({ type: 'code', value: ';' });
        statements.push(current);
        current = [];
      }
    }
  }

  if (current.some((t) => t.type !== 'code' || t.value.trim().length > 0)) {
    statements.push(current);
  }

  return statements;
}

/**
 * Extract normalized SQL text without comments for statement classification.
 */
function extractCodeText(stmt: SqlToken[]): string {
  return stmt
    .filter((t) => t.type !== 'line_comment' && t.type !== 'block_comment')
    .map((t) => t.value)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function classifyNoiseStatement(normalizedCode: string): string | null {
  if (!normalizedCode || normalizedCode === ';') {
    return null;
  }

  // Strip trailing semicolon for pattern matching
  const body = normalizedCode.replace(/;\s*$/, '').trim();

  // SET ...; (pg_dump session GUC settings)
  if (/^SET\s+/i.test(body)) {
    return 'SET directives';
  }

  // SELECT pg_catalog.set_config(...); or SELECT set_config(...);
  if (/^SELECT\s+(?:pg_catalog\.)?set_config\s*\(/i.test(body)) {
    return 'pg_catalog.set_config calls';
  }

  // ALTER ... OWNER TO ...;
  if (
    /^ALTER\s+(?:TABLE|SEQUENCE|VIEW|MATERIALIZED\s+VIEW|SCHEMA|INDEX|TYPE|FUNCTION|PROCEDURE|DOMAIN|AGGREGATE|TRIGGER|TEXT\s+SEARCH|FOREIGN|SERVER|PUBLICATION|SUBSCRIPTION)\b[\s\S]*\bOWNER\s+TO\b/i.test(
      body
    )
  ) {
    return 'OWNER TO statements';
  }

  // ALTER ... SET TABLESPACE ...;
  if (
    /^ALTER\s+(?:TABLE|INDEX|MATERIALIZED\s+VIEW)\b[\s\S]*\bSET\s+TABLESPACE\b/i.test(
      body
    )
  ) {
    return 'TABLESPACE directives';
  }

  // CREATE EXTENSION ...; and COMMENT ON EXTENSION ...;
  if (/^CREATE\s+EXTENSION\b/i.test(body) || /^COMMENT\s+ON\s+EXTENSION\b/i.test(body)) {
    return 'CREATE EXTENSION statements';
  }

  return null;
}

/**
 * Strip inline TABLESPACE clauses (e.g. `USING INDEX TABLESPACE pg_default` or `TABLESPACE pg_default`)
 * from code tokens without touching string literals or comments.
 */
function stripInlineTablespace(stmt: SqlToken[]): {
  tokens: SqlToken[];
  stripped: boolean;
} {
  let stripped = false;
  const out: SqlToken[] = [];

  for (let i = 0; i < stmt.length; i += 1) {
    const token = stmt[i];
    if (token.type !== 'code') {
      out.push(token);
      continue;
    }

    // Match `USING INDEX TABLESPACE ident` or `TABLESPACE ident`
    let value = token.value;
    const inlineRegex = /\b(?:USING\s+INDEX\s+)?TABLESPACE\s+(?:[A-Za-z_][A-Za-z0-9_$]*)/gi;
    if (inlineRegex.test(value)) {
      stripped = true;
      value = value.replace(inlineRegex, '');
    }

    // Also handle `TABLESPACE "quoted_ident"` where the next token is a double_quote
    const trailingTablespaceRegex = /\b(?:USING\s+INDEX\s+)?TABLESPACE\s*$/i;
    if (
      trailingTablespaceRegex.test(value) &&
      i + 1 < stmt.length &&
      stmt[i + 1].type === 'double_quote'
    ) {
      stripped = true;
      value = value.replace(trailingTablespaceRegex, '');
      i += 1; // Skip the quoted tablespace name token
    }

    out.push({ type: 'code', value });
  }

  return { tokens: out, stripped };
}

/**
 * Strip pg_dump backslash meta-commands (e.g. `\connect`, `\restrict`, `\unrestrict`)
 * before statement tokenization.
 */
function stripMetaCommands(rawSql: string): {
  sql: string;
  removedCount: number;
} {
  let removedCount = 0;
  const lines = rawSql.split(/\r?\n/);
  const kept: string[] = [];

  for (const line of lines) {
    if (/^\s*\\(?:restrict|unrestrict|connect|c)\b/i.test(line)) {
      removedCount += 1;
      continue;
    }
    kept.push(line);
  }

  return { sql: kept.join('\n'), removedCount };
}

/**
 * Sanitize pasted DDL or `pg_dump --schema-only` output so it executes cleanly
 * inside an isolated in-browser PGlite instance without role, tablespace,
 * extension, or session-config errors.
 */
export function sanitizeDdl(
  rawDdl: string,
  enabled = true
): SanitizeDdlResult {
  const trimmed = rawDdl.trim();
  if (!trimmed) {
    return {
      sanitizedSql: '',
      removedCount: 0,
      removedCategories: [],
      warnings: [],
    };
  }

  if (!enabled) {
    return {
      sanitizedSql: trimmed,
      removedCount: 0,
      removedCategories: [],
      warnings: [],
    };
  }

  const categorySet = new Set<string>();
  const warnings: string[] = [];

  const metaStripped = stripMetaCommands(rawDdl);
  let removedCount = metaStripped.removedCount;
  if (metaStripped.removedCount > 0) {
    categorySet.add('psql meta-commands');
  }

  const statements = splitStatements(metaStripped.sql);
  const keptChunks: string[] = [];

  for (const stmt of statements) {
    const normalizedCode = extractCodeText(stmt);

    // Keep comment-only chunks only if needed, otherwise skip blank chunks
    if (!normalizedCode) {
      continue;
    }

    const noiseCategory = classifyNoiseStatement(normalizedCode);
    if (noiseCategory) {
      removedCount += 1;
      categorySet.add(noiseCategory);
      continue;
    }

    const { tokens, stripped } = stripInlineTablespace(stmt);
    if (stripped) {
      removedCount += 1;
      categorySet.add('TABLESPACE directives');
    }

    const rebuilt = tokens.map((t) => t.value).join('').trim();
    if (rebuilt.length > 0 && rebuilt !== ';') {
      keptChunks.push(rebuilt);
    }
  }

  if (keptChunks.length === 0 && removedCount > 0) {
    warnings.push(
      'All statements in the input were pg_dump metadata directives. Paste CREATE TABLE DDL to build a schema.'
    );
  }

  return {
    sanitizedSql: keptChunks.join('\n\n'),
    removedCount,
    removedCategories: Array.from(categorySet),
    warnings,
  };
}
