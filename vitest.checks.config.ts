import { defineConfig } from 'vitest/config';

/** Unit checks that sit outside the workspaces: the attack-run predicate and the e2e playback gate. */
export default defineConfig({
  test: {
    include: ['scripts/security/**/*.test.ts', 'e2e/helpers/**/*.test.ts'],
  },
});
