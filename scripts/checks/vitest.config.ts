import { defineConfig } from 'vitest/config';

/** Runs the Forge skip/xfail gate tests without editing the shared checks config. */
export default defineConfig({
  test: {
    include: ['scripts/checks/**/*.test.ts'],
  },
});
