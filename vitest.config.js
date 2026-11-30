import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 60000,
    hookTimeout: 120000,
    globals: true,
    environment: 'node',
    setupFiles: ['./tests/setup.js'],
    // e2e suites share one live stack + one database and call `seed`; they must not overlap.
    fileParallelism: false,
    include: ['tests/**/*.test.js', 'services/*/tests/**/*.test.js', 'packages/*/tests/**/*.test.js']
  }
});
