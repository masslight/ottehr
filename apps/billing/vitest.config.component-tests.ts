import react from '@vitejs/plugin-react';
import dotenv from 'dotenv';
import path from 'path';
import { defineConfig } from 'vitest/config';

const envName = process.env.ENV || 'local';
dotenv.config({ path: path.resolve(__dirname, `env/.env.${envName}`) });

export default defineConfig({
  test: {
    // Disable globals to avoid conflicts with Playwright's expect during test execution
    globals: false,
    include: ['**/*.test.tsx'],
    setupFiles: ['../../packages/test-utils/lib/no-network.setup.ts', './tests/component/setup.ts'],
    environment: 'jsdom',
    // Since Node 25 there is a built-in localStorage global, undefined unless Node is given a file for it.
    // Vitest keeps it in place of the DOM environment's, so turn it off for the test workers. A Node
    // without the global doesn't have the flag either.
    execArgv: 'localStorage' in globalThis ? ['--no-webstorage'] : [],
    testTimeout: 30_000, // 30 seconds
    retry: 1,
    coverage: {
      provider: 'v8',
      reporter: ['lcov', 'text-summary', 'json'],
      reportsDirectory: './coverage/component',
      include: ['src/**/*.{ts,tsx}'],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/**/*.spec.{ts,tsx}',
        'src/**/*.d.ts',
        'src/**/types/**',
        'src/**/__mocks__/**',
      ],
    },
  },
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
  },
});
