import { describe, test, expect } from 'vitest';
import express from 'express';
import cors from 'cors';
import request from 'supertest';
import { parseAllowedOrigins, buildCorsOptions } from '../src/middleware/cors.js';

function appWith(allowed) {
  const app = express();
  app.use(cors(buildCorsOptions(allowed)));
  app.get('/ping', (req, res) => res.json({ ok: true }));
  return app;
}

describe('parseAllowedOrigins', () => {
  test('splits a comma list, trims spaces and trailing slashes', () => {
    expect(parseAllowedOrigins(' http://a.com/ , https://b.com ')).toEqual(['http://a.com', 'https://b.com']);
  });
  test('falls back to the local dev origins when CORS_ORIGIN is unset', () => {
    expect(parseAllowedOrigins('')).toEqual(['http://localhost:5173', 'http://127.0.0.1:5173']);
  });
});

describe('CORS allow-list', () => {
  const app = appWith(['https://shop.example.com']);

  test('allowed origin gets the Access-Control-Allow-Origin header (with credentials)', async () => {
    const res = await request(app).get('/ping').set('Origin', 'https://shop.example.com');
    expect(res.headers['access-control-allow-origin']).toBe('https://shop.example.com');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  test('an unlisted origin gets NO allow-origin header, so the browser blocks it', async () => {
    const res = await request(app).get('/ping').set('Origin', 'https://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('a look-alike origin (suffix/prefix trick) is not allowed', async () => {
    for (const origin of ['https://shop.example.com.evil.io', 'http://shop.example.com', 'https://evil-shop.example.com']) {
      const res = await request(app).get('/ping').set('Origin', origin);
      expect(res.headers['access-control-allow-origin'], origin).toBeUndefined();
    }
  });

  test('preflight from a bad origin is not approved', async () => {
    const res = await request(app).options('/ping').set('Origin', 'https://evil.example').set('Access-Control-Request-Method', 'POST');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  test('requests without an Origin header (curl, server-to-server) still work', async () => {
    const res = await request(app).get('/ping');
    expect(res.status).toBe(200);
  });

  test('"*" must be requested explicitly', async () => {
    const open = appWith(['*']);
    const res = await request(open).get('/ping').set('Origin', 'https://anything.example');
    expect(res.headers['access-control-allow-origin']).toBe('https://anything.example');
  });
});
