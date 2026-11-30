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
