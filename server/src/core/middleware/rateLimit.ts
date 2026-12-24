import rateLimit from 'express-rate-limit';
import type { RequestHandler } from 'express';

const passthrough: RequestHandler = (_req, _res, next) => next();

function isRateLimitDisabled(): boolean {
  return (
    process.env.DISABLE_RATE_LIMIT === 'true' ||
    process.env.NODE_ENV === 'test'
  );
}

export function createBenchmarkLimiter(): RequestHandler {
  if (isRateLimitDisabled()) {
    return passthrough;
  }
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 45,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many benchmark requests. Please wait a moment and try again.',
      code: 'RATE_LIMITED',
    },
  });
}

export function createIndexToggleLimiter(): RequestHandler {
  if (isRateLimitDisabled()) {
    return passthrough;
  }
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 20,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'Too many index toggle operations. Please wait a moment and try again.',
      code: 'RATE_LIMITED',
    },
  });
}

export function createApiLimiter(): RequestHandler {
  if (isRateLimitDisabled()) {
    return passthrough;
  }
  return rateLimit({
    windowMs: 60 * 1000,
    limit: 180,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: {
      error: 'API rate limit exceeded. Please retry shortly.',
      code: 'RATE_LIMITED',
    },
  });
}
