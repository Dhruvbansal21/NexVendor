import { logger } from '@marketplace/shared';

/**
 * CORS allow-list. Browsers may only call the API from origins listed in CORS_ORIGIN
 * (comma-separated, e.g. "http://localhost:5173,https://shop.example.com").
 *
 * - Requests with no Origin header (curl, server-to-server, same-origin GETs) are not CORS requests and pass.
 * - "*" is still possible but must be asked for explicitly, and logs a warning (credentials + any origin is unsafe).
 */
const DEFAULT_ORIGINS = 'http://localhost:5173,http://127.0.0.1:5173';

export function parseAllowedOrigins(value = process.env.CORS_ORIGIN) {
  return (value || DEFAULT_ORIGINS)
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

export function buildCorsOptions(allowed = parseAllowedOrigins()) {
  const allowAll = allowed.includes('*');
  if (allowAll) logger.warn('[Gateway] CORS_ORIGIN="*": every website may call this API with credentials. Use an explicit list.');

  return {
    origin: (origin, callback) => {
      if (!origin || allowAll || allowed.includes(origin)) return callback(null, true);
      return callback(null, false); // no Access-Control-Allow-Origin header => the browser blocks the response
    },
    credentials: true,
    exposedHeaders: ['x-correlation-id', 'Idempotent-Replay']
  };
}
