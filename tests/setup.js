// Load the repo-root .env for every test file (Mongo/Atlas URIs, broker URL, secrets).
import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config({ path: path.resolve(import.meta.dirname, '../.env') });
