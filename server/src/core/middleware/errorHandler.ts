import type { ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

export class AppError extends Error {
  public readonly statusCode: number;
  public readonly code: string;
  public readonly details?: unknown;

  constructor(
    message: string,
    statusCode = 400,
    code = 'BAD_REQUEST',
    details?: unknown
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: err.message,
      code: err.code,
      ...(err.details !== undefined ? { details: err.details } : {}),
    });
    return;
  }

  if (err instanceof ZodError) {
    res.status(400).json({
      error: 'Invalid request payload.',
      code: 'VALIDATION_ERROR',
      details: err.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
    return;
  }

  const pgErr = err as { code?: string; message?: string; detail?: string };
  if (pgErr && typeof pgErr.code === 'string') {
    // PostgreSQL statement timeout (57014)
    if (pgErr.code === '57014') {
      res.status(408).json({
        error:
          'Query exceeded the 4000ms execution timeout. Try adding a selective filter, LIMIT, or enabling an index.',
        code: 'QUERY_TIMEOUT',
      });
      return;
    }

    // Read-only SQL transaction violation (25006)
    if (pgErr.code === '25006') {
      res.status(403).json({
        error: 'Write operations are blocked inside the read-only SQL sandbox.',
        code: 'READ_ONLY_VIOLATION',
      });
      return;
    }

    // Syntax / undefined table / undefined column errors (42xxx)
    if (pgErr.code.startsWith('42') || pgErr.code.startsWith('22')) {
      res.status(400).json({
        error: pgErr.message || 'SQL execution error.',
        code: 'SQL_ERROR',
        ...(pgErr.detail ? { details: pgErr.detail } : {}),
      });
      return;
    }
  }

  console.error('[server] Unhandled error:', err);
  res.status(500).json({
    error: 'Internal server error.',
    code: 'INTERNAL_ERROR',
  });
};
