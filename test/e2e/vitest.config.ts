import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/e2e/**/*.test.ts'],
    env: { EDU_E2E_RUN: '1' },
    silent: false, // Print the real-host JSON matrix even when every host skips.
    testTimeout: 120_000,
    hookTimeout: 30_000,
  },
});
