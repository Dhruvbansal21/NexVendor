// Load the repo-root .env for every test file (Mongo/Atlas URIs, broker URL, secrets).
import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') });

// CI has no .env: give unit tests throw-away secrets (never used by a deployed service).
process.env.JWT_SECRET ||= 'unit-test-only-jwt-secret-0123456789abcdef';
process.env.INTERNAL_API_KEY ||= 'unit-test-only-internal-key';
