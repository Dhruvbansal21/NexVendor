import rateLimit from 'express-rate-limit';

const WINDOW_MS = 60 * 1000; // 1 minute

export const apiLimiter = rateLimit({
  windowMs: WINDOW_MS,
  max: process.env.NODE_ENV === 'test' ? 5000 : 300, // flexible in test/dev
  standardHeaders: true,
  legacyHeaders: false,
  handler: (req, res) => {
    const retryAfterSeconds = Math.ceil(WINDOW_MS / 1000);
    res.status(429).json({
      error: {
        code: 'RATE_LIMIT_EXCEEDED',
        message: `Too many requests from this IP. Please try again after ${retryAfterSeconds} seconds.`,
        details: [{ retryAfterSeconds }],
        correlationId: req.correlationId || 'unknown'
      }
    });
  }
});

/**
 * Brute-force protection for POST /api/auth/login.
 * Only FAILED attempts count (skipSuccessfulRequests), so normal users are never blocked,
 * but one IP guessing passwords is cut off after `max` failures per window.
 */
export function createLoginLimiter({
  windowMs = Number(process.env.LOGIN_LIMIT_WINDOW_MS) || 15 * 60 * 1000,
  max = Number(process.env.LOGIN_LIMIT_MAX_FAILURES) || 10
} = {}) {
  return rateLimit({
    windowMs,
    max,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res) => {
      const retryAfterSeconds = Math.ceil(windowMs / 1000);
      res.status(429).json({
        error: {
          code: 'TOO_MANY_LOGIN_ATTEMPTS',
          message: `Too many failed login attempts. Try again in ${Math.ceil(retryAfterSeconds / 60)} minute(s).`,
          details: [{ retryAfterSeconds }],
          correlationId: req.correlationId || 'unknown'
        }
      });
    }
  });
}

export const loginLimiter = createLoginLimiter();
