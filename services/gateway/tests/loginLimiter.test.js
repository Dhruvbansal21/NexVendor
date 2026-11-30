import { describe, test, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createLoginLimiter } from '../src/middleware/rateLimit.js';

/** Tiny stand-in for the real login route: password "right" succeeds, anything else is a 401. */
function buildApp(max) {
  const app = express();
  app.use(express.json());
  app.post('/api/auth/login', createLoginLimiter({ max, windowMs: 60_000 }), (req, res) => {
    if (req.body.password === 'right') return res.json({ ok: true });
    return res.status(401).json({ error: { code: 'INVALID_CREDENTIALS' } });
  });
  return app;
}

describe('login brute-force limiter', () => {
  test('blocks an IP after `max` failed attempts with 429 TOO_MANY_LOGIN_ATTEMPTS', async () => {
    const app = buildApp(3);
    for (let i = 0; i < 3; i += 1) {
      const res = await request(app).post('/api/auth/login').send({ password: 'wrong' });
      expect(res.status).toBe(401);
    }
    const blocked = await request(app).post('/api/auth/login').send({ password: 'wrong' });
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_LOGIN_ATTEMPTS');
    expect(blocked.body.error.details[0].retryAfterSeconds).toBe(60);
  });

  test('successful logins are not counted, so normal users are never locked out', async () => {
    const app = buildApp(2);
    for (let i = 0; i < 10; i += 1) {
      const res = await request(app).post('/api/auth/login').send({ password: 'right' });
      expect(res.status).toBe(200);
    }
    const wrong = await request(app).post('/api/auth/login').send({ password: 'wrong' });
    expect(wrong.status).toBe(401);
  });
});
