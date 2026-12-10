import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// M02-07: `pnpm --filter @whin-mkt/api eval:live` only (eval/live.mjs starts it). It uses this copy's
// .env as is: the development database and the configured AI provider. Never part of pnpm test.
export default defineConfig({
  plugins: [swc.vite()],
  test: {
    include: ['eval/live.eval.ts', 'eval/insights-live.eval.ts'],
    testTimeout: 30 * 60_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    maxWorkers: 1,
  },
});
