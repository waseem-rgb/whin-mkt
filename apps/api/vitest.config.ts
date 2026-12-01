import swc from 'unplugin-swc';
import { defineConfig } from 'vitest/config';

// SWC keeps the decorator metadata NestJS needs for dependency injection.
export default defineConfig({
  plugins: [swc.vite()],
  test: {
    testTimeout: 30_000,
    hookTimeout: 60_000,
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'eval/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup-env.ts'],
    // Test files share one database, so they run one after another.
    fileParallelism: false,
    maxWorkers: 1,
  },
});
