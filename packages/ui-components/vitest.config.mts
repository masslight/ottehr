import { mergeConfig } from 'vite';
import { defineConfig } from 'vitest/config';
import viteConfig from './vite.config.mjs';

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      environment: 'happy-dom',
      // Since Node 25 there is a built-in localStorage global, undefined unless Node is given a file for it.
      // Vitest keeps it in place of the DOM environment's, so turn it off for the test workers. A Node
      // without the global doesn't have the flag either.
      execArgv: 'localStorage' in globalThis ? ['--no-webstorage'] : [],
      setupFiles: ['../test-utils/lib/no-network.setup.ts', './vitest.setup.ts'],
      coverage: {
        provider: 'v8',
        reporter: ['lcov', 'text-summary', 'json'],
        reportsDirectory: './coverage',
        include: ['lib/**/*.{ts,tsx}'],
        exclude: ['lib/**/*.test.{ts,tsx}', 'lib/**/*.spec.{ts,tsx}', 'lib/**/*.d.ts'],
      },
    },
  })
);
