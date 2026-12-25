import { AppError } from '../../core/middleware/errorHandler.js';

export interface SqlValidationResult {
  valid: boolean;
  normalizedSql?: string;
  reason?: string;
}

const MAX_SQL_LENGTH = 20_000;

const FORBIDDEN_KEYWORDS = new Set([
  'insert',
  'update',
  'delete',
  'drop',
  'alter',
  'create',
  'truncate',
  'grant',
  'revoke',
  'copy',
  'execute',
  'prepare',
  'deallocate',
  'call',
  'do',
  'set',
  'reset',
  'show',
  'explain',
  'vacuum',
  'analyze',
  'cluster',
  'reindex',
  'lock',
  'listen',
  'notify',
  'unlisten',
  'load',
  'discard',
  'checkpoint',
  'merge',
  'import',
  'refresh',
  'comment',
  'begin',
  'commit',
  'rollback',
  'savepoint',
  'release',
  'transaction',
  'into',
  'security',
  'uescape',
]);

const FORBIDDEN_FUNCTIONS = new Set([
  'pg_sleep',
  'pg_sleep_for',
  'pg_sleep_until',
  'pg_read_file',
  'pg_read_binary_file',
  'pg_ls_dir',
  'pg_ls_logdir',
  'pg_ls_waldir',
  'pg_ls_tmpdir',
  'pg_ls_archive_statusdir',
  'pg_ls_logicalsnapdir',
  'pg_ls_logicalmapdir',
  'pg_ls_replslotdir',
  'pg_stat_file',
  'pg_terminate_backend',
  'pg_cancel_backend',
  'pg_reload_conf',
  'pg_rotate_logfile',
  'pg_switch_wal',
  'pg_create_restore_point',
  'pg_start_backup',
  'pg_stop_backup',
  'pg_backup_start',
  'pg_backup_stop',
  'pg_advisory_lock',
  'pg_advisory_xact_lock',
  'pg_advisory_xact_lock_shared',
  'pg_try_advisory_lock',
  'pg_try_advisory_xact_lock',
  'pg_try_advisory_xact_lock_shared',
  'pg_advisory_lock_shared',
  'pg_try_advisory_lock_shared',
  'pg_export_snapshot',
  'pg_import_system_collations',
  'pg_log_backend_memory_contexts',
  'pg_file_write',
  'pg_file_unlink',
  'pg_file_rename',
  'lo_import',
  'lo_export',
  'lo_create',
  'lo_unlink',
  'lo_put',
  'lo_get',
  'lo_from_bytea',
  'dblink',
  'dblink_exec',
  'dblink_connect',
  'dblink_connect_u',
  'dblink_send_query',
  'dblink_open',
  'set_config',
  'query_to_xml',
  'query_to_xmlschema',
  'query_to_xml_and_xmlschema',
  'table_to_xml',
  'table_to_xmlschema',
  'table_to_xml_and_xmlschema',
  'schema_to_xml',
  'schema_to_xmlschema',
  'schema_to_xml_and_xmlschema',
  'database_to_xml',
  'database_to_xmlschema',
  'database_to_xml_and_xmlschema',
  'cursor_to_xml',
  'cursor_to_xmlschema',
]);

const FORBIDDEN_FUNCTION_PATTERN =
  /^(?:pg_advisory_|pg_try_advisory_|pg_ls_|pg_read_|pg_file_|pg_terminate_|pg_cancel_|pg_sleep|pg_backup_|pg_start_backup|pg_stop_backup|pg_switch_|pg_reload_|pg_rotate_|pg_create_restore|pg_export_snapshot|pg_import_|pg_log_backend|lo_|dblink)|_to_xml/i;

const FORBIDDEN_SYSTEM_RELATIONS = new Set([
  'pg_authid',
  'pg_auth_members',
  'pg_shadow',
  'pg_roles',
  'pg_user',
  'pg_hba_file_rules',
  'pg_file_settings',
  'pg_config',
  'pg_stat_activity',
  'pg_stat_ssl',
  'pg_stat_gssapi',
  'pg_stat_replication',
]);

function isForbiddenFunctionName(lowerName: string): boolean {
  return (
    FORBIDDEN_FUNCTIONS.has(lowerName) ||
    FORBIDDEN_FUNCTION_PATTERN.test(lowerName)
  );
}

interface Token {
  type: 'word' | 'quoted_ident' | 'string' | 'semicolon' | 'symbol';
  value: string;
  start: number;
  end: number;
}

interface TokenizeResult {
  ok: true;
  tokens: Token[];
  cleanedSql: string;
}

interface TokenizeError {
  ok: false;
  reason: string;
}

function tokenizeSql(sql: string): TokenizeResult | TokenizeError {
  const tokens: Token[] = [];
  const cleanedChunks: string[] = [];
  let i = 0;
  const n = sql.length;

  while (i < n) {
    const ch = sql[i];
    const next = i + 1 < n ? sql[i + 1] : '';

    // Whitespace
    if (/\s/.test(ch)) {
      cleanedChunks.push(ch);
      i += 1;
      continue;
    }

    // Single-line comment: -- ... \n
    if (ch === '-' && next === '-') {
      i += 2;
      while (i < n && sql[i] !== '\n') {
        i += 1;
      }
      cleanedChunks.push(' ');
      continue;
    }

    // Block comment (PostgreSQL supports nested /* /* */ */)
    if (ch === '/' && next === '*') {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === '/' && i + 1 < n && sql[i + 1] === '*') {
          depth += 1;
          i += 2;
        } else if (sql[i] === '*' && i + 1 < n && sql[i + 1] === '/') {
          depth -= 1;
          i += 2;
        } else {
          i += 1;
        }
      }
      if (depth !== 0) {
        return { ok: false, reason: 'Unclosed block comment in SQL query.' };
      }
      cleanedChunks.push(' ');
      continue;
    }

    // Reject PostgreSQL Unicode-escaped identifiers and string literals (U&"..." / U&'...')
    if (
      (ch === 'u' || ch === 'U') &&
      next === '&' &&
      i + 2 < n &&
      (sql[i + 2] === '"' || sql[i + 2] === "'")
    ) {
      return {
        ok: false,
        reason: 'Unicode-escaped literals and identifiers are not permitted.',
      };
    }

    // Reject dollar-quoted strings ($$...$$ or $tag$...$tag$)
    if (ch === '$') {
      const rest = sql.slice(i);
      if (/^\$[A-Za-z_0-9]*\$/.test(rest)) {
        return {
          ok: false,
          reason: 'Dollar-quoted literals ($$) are not permitted in read-only queries.',
        };
      }
    }

    // Single-quoted string literal (including E'...' escape syntax)
    if (
      ch === "'" ||
      ((ch === 'e' || ch === 'E') && next === "'")
    ) {
      const start = i;
      const isEscapeString = ch !== "'";
      if (isEscapeString) {
        i += 1; // skip E
      }
      i += 1; // skip opening '
      let closed = false;
      while (i < n) {
        if (isEscapeString && sql[i] === '\\' && i + 1 < n) {
          i += 2;
          continue;
        }
        if (sql[i] === "'") {
          if (i + 1 < n && sql[i + 1] === "'") {
            i += 2; // escaped single quote
            continue;
          }
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        return { ok: false, reason: 'Unclosed string literal in SQL query.' };
      }
      const raw = sql.slice(start, i);
      cleanedChunks.push(raw);
      tokens.push({ type: 'string', value: raw, start, end: i });
      continue;
    }

    // Double-quoted identifier
    if (ch === '"') {
      const start = i;
      i += 1;
      let ident = '';
      let closed = false;
      while (i < n) {
        if (sql[i] === '"') {
          if (i + 1 < n && sql[i + 1] === '"') {
            ident += '"';
            i += 2;
            continue;
          }
          i += 1;
          closed = true;
          break;
        }
        ident += sql[i];
        i += 1;
      }
      if (!closed) {
        return { ok: false, reason: 'Unclosed quoted identifier in SQL query.' };
      }
      const raw = sql.slice(start, i);
      cleanedChunks.push(raw);
      tokens.push({ type: 'quoted_ident', value: ident, start, end: i });
      continue;
    }

    // Semicolon
    if (ch === ';') {
      cleanedChunks.push(';');
      tokens.push({ type: 'semicolon', value: ';', start: i, end: i + 1 });
      i += 1;
      continue;
    }

    // Unquoted word (keyword or identifier)
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      i += 1;
      while (i < n && /[A-Za-z0-9_$]/.test(sql[i])) {
        i += 1;
      }
      const word = sql.slice(start, i);
      cleanedChunks.push(word);
      tokens.push({ type: 'word', value: word, start, end: i });
      continue;
    }

    // Numbers or punctuation/operators
    cleanedChunks.push(ch);
    tokens.push({ type: 'symbol', value: ch, start: i, end: i + 1 });
    i += 1;
  }

  return {
    ok: true,
    tokens,
    cleanedSql: cleanedChunks.join(''),
  };
}

export function validateReadOnlySql(rawSql: string): SqlValidationResult {
  if (typeof rawSql !== 'string') {
    return { valid: false, reason: 'SQL query must be a string.' };
  }

  const trimmed = rawSql.trim();
  if (!trimmed) {
    return { valid: false, reason: 'SQL query cannot be empty.' };
  }

  if (trimmed.length > MAX_SQL_LENGTH) {
    return {
      valid: false,
      reason: `SQL query exceeds maximum allowed length of ${MAX_SQL_LENGTH} characters.`,
    };
  }

  const tokenized = tokenizeSql(trimmed);
  if (!tokenized.ok) {
    return { valid: false, reason: tokenized.reason };
  }

  const { tokens, cleanedSql } = tokenized;
  if (tokens.length === 0) {
    return { valid: false, reason: 'SQL query contains only comments or whitespace.' };
  }

  // Allow at most one optional trailing semicolon at the very end of the token stream
  let effectiveTokens = tokens;
  let normalizedSql = cleanedSql.trim();

  const semicolonIndices: number[] = [];
  for (let idx = 0; idx < tokens.length; idx += 1) {
    if (tokens[idx].type === 'semicolon') {
      semicolonIndices.push(idx);
    }
  }

  if (semicolonIndices.length > 1) {
    return {
      valid: false,
      reason: 'Multiple statements (semicolons) are not permitted.',
    };
  }

  if (semicolonIndices.length === 1) {
    const semiIdx = semicolonIndices[0];
    if (semiIdx !== tokens.length - 1) {
      return {
        valid: false,
        reason: 'Semicolons inside queries or stacked statements are not permitted.',
      };
    }
    effectiveTokens = tokens.slice(0, -1);
    normalizedSql = normalizedSql.replace(/;\s*$/, '').trim();
  }

  if (effectiveTokens.length === 0) {
    return { valid: false, reason: 'SQL query cannot be empty.' };
  }

  // First token must be SELECT or WITH
  const firstToken = effectiveTokens[0];
  if (firstToken.type !== 'word') {
    return {
      valid: false,
      reason: 'Only single SELECT or WITH ... SELECT statements are permitted.',
    };
  }

  const firstWord = firstToken.value.toLowerCase();
  if (firstWord !== 'select' && firstWord !== 'with') {
    return {
      valid: false,
      reason: `Query must begin with SELECT or WITH (found "${firstToken.value.toUpperCase()}").`,
    };
  }

  let hasSelect = firstWord === 'select';

  for (let idx = 0; idx < effectiveTokens.length; idx += 1) {
    const token = effectiveTokens[idx];

    if (token.type === 'word') {
      const lower = token.value.toLowerCase();

      if (lower === 'select') {
        hasSelect = true;
      }

      if (FORBIDDEN_KEYWORDS.has(lower)) {
        return {
          valid: false,
          reason: `Forbidden SQL keyword "${token.value.toUpperCase()}" is not permitted in read-only benchmarks.`,
        };
      }

      if (isForbiddenFunctionName(lower)) {
        return {
          valid: false,
          reason: `Restricted PostgreSQL function "${lower}" is blocked for sandbox safety.`,
        };
      }

      if (FORBIDDEN_SYSTEM_RELATIONS.has(lower)) {
        return {
          valid: false,
          reason: `Access to system catalog "${lower}" is restricted.`,
        };
      }

      // Reject row-level locking clauses: FOR UPDATE / FOR NO KEY UPDATE / FOR SHARE / FOR KEY SHARE
      if (lower === 'for' && idx + 1 < effectiveTokens.length) {
        const nextTok = effectiveTokens[idx + 1];
        if (nextTok.type === 'word') {
          const nextLower = nextTok.value.toLowerCase();
          if (
            nextLower === 'update' ||
            nextLower === 'share' ||
            nextLower === 'no' ||
            nextLower === 'key'
          ) {
            return {
              valid: false,
              reason: 'Row-locking clauses (FOR UPDATE / FOR SHARE) are not permitted.',
            };
          }
        }
      }
    } else if (token.type === 'quoted_ident') {
      const lower = token.value.toLowerCase();
      if (isForbiddenFunctionName(lower)) {
        return {
          valid: false,
          reason: `Restricted PostgreSQL function "${lower}" is blocked for sandbox safety.`,
        };
      }
      if (FORBIDDEN_SYSTEM_RELATIONS.has(lower)) {
        return {
          valid: false,
          reason: `Access to system catalog "${lower}" is restricted.`,
        };
      }
    }
  }

  if (!hasSelect) {
    return {
      valid: false,
      reason: 'CTE queries starting with WITH must contain a SELECT statement.',
    };
  }

  return {
    valid: true,
    normalizedSql,
  };
}

export function assertValidReadOnlySql(rawSql: string): string {
  const result = validateReadOnlySql(rawSql);
  if (!result.valid || !result.normalizedSql) {
    throw new AppError(
      result.reason || 'Invalid SQL query.',
      400,
      'SQL_VALIDATION_ERROR'
    );
  }
  return result.normalizedSql;
}
