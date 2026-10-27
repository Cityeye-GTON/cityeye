/**
 * Error taxonomy for the API layer.
 *
 * Routes throw subclasses of `AppError`, the wrapper in
 * `withRouteInstrumentation` (or the route's catch) maps them to HTTP
 * responses with consistent shape:
 *
 *   { error: <short>, code: <stable-string>, detail?: <human> }
 *
 * Stable `code` values let the client localize messages without parsing
 * `detail`. New codes go in CODES below.
 */

export const CODES = {
  // 4xx — caller's fault
  VALIDATION: 'validation_error',
  AUTH: 'auth_required',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  RATE_LIMIT: 'rate_limited',
  MODERATION: 'moderation_rejected',

  // 5xx — our fault
  AI_UNAVAILABLE: 'ai_unavailable',
  AI_TIMEOUT: 'ai_timeout',
  AI_RESPONSE_INVALID: 'ai_response_invalid',
  DB_ERROR: 'db_error',
  UPSTREAM: 'upstream_error',
  INTERNAL: 'internal_error',
};

export class AppError extends Error {
  constructor(
    message,
    { statusCode = 500, code = CODES.INTERNAL, detail = null, cause = null } = {},
  ) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.detail = detail;
    if (cause) this.cause = cause;
  }

  toJSON() {
    return {
      error: this.message,
      code: this.code,
      ...(this.detail ? { detail: this.detail } : {}),
    };
  }
}

export class ValidationError extends AppError {
  constructor(message, detail) {
    super(message, { statusCode: 400, code: CODES.VALIDATION, detail });
    this.name = 'ValidationError';
  }
}

export class AuthError extends AppError {
  constructor(message = 'Authentication required') {
    super(message, { statusCode: 401, code: CODES.AUTH });
    this.name = 'AuthError';
  }
}

export class ForbiddenError extends AppError {
  constructor(message = 'Forbidden') {
    super(message, { statusCode: 403, code: CODES.FORBIDDEN });
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends AppError {
  constructor(resource = 'Resource') {
    super(`${resource} not found`, { statusCode: 404, code: CODES.NOT_FOUND });
    this.name = 'NotFoundError';
  }
}

export class UpstreamError extends AppError {
  constructor(message, { code = CODES.UPSTREAM, cause = null, detail = null } = {}) {
    super(message, { statusCode: 502, code, detail, cause });
    this.name = 'UpstreamError';
  }
}

/**
 * Lift an unknown thrown value into an AppError. Idempotent.
 */
export function toAppError(err, fallbackMessage = 'Internal error') {
  if (err instanceof AppError) return err;
  const message = err?.message || fallbackMessage;
  const statusCode = Number(err?.statusCode) || 500;
  return new AppError(message, {
    statusCode,
    code: statusCode >= 500 ? CODES.INTERNAL : CODES.VALIDATION,
    cause: err,
  });
}
