/**
 * Structured application error used across all microservices.
 * Differentiates operational errors (expected, e.g. validation) from
 * programmer errors via the `isOperational` flag.
 *
 * @extends Error
 */
export class AppError extends Error {
  /**
   * @param {string} message  - Human-readable error description
   * @param {number} statusCode - HTTP status code (default 500)
   * @param {string} code     - Machine-readable error code, e.g. 'VENDOR_NOT_VERIFIED'
   * @param {Array}  details  - Optional array of field-level error details
   */
  constructor(message, statusCode = 500, code = 'INTERNAL_SERVER_ERROR', details = []) {
    super(message);
    this.name = 'AppError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
    this.isOperational = true;
    Error.captureStackTrace(this, this.constructor);
  }
}

/** Creates a 400 Bad Request error. */
export function badRequest(message = 'Bad Request', details = [], code = 'BAD_REQUEST') {
  return new AppError(message, 400, code, details);
}

/** Creates a 401 Unauthorized error. */
export function unauthorized(message = 'Unauthorized', code = 'UNAUTHORIZED') {
  return new AppError(message, 401, code);
}

/** Creates a 403 Forbidden error. */
export function forbidden(message = 'Forbidden: insufficient permissions', code = 'FORBIDDEN') {
  return new AppError(message, 403, code);
}

/** Creates a 404 Not Found error. */
export function notFound(message = 'Resource not found', code = 'NOT_FOUND') {
  return new AppError(message, 404, code);
}

/** Creates a 409 Conflict error (e.g. stock unavailable, duplicate key). */
export function conflict(message = 'Conflict', code = 'CONFLICT', details = []) {
  return new AppError(message, 409, code, details);
}
