import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/src/**/*.int.test.ts'],
    environment: 'node',
    testTimeout: 120_000,
  },
});
