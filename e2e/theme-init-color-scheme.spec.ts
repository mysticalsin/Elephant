import { expect, test } from '@playwright/test';

/**
 * theme-init.js sets or clears the `dark` class before the module stylesheet arrives.
 * The used color-scheme has to match that class while the stylesheet is still held,
 * or the first frame stays "normal" (the flake in helpers/a11y.ts).
 */
const CSS_HOLD_MS = 6_000;

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`first paint (${scheme})`, () => {
    test.use({ colorScheme: scheme });

    test('computed color-scheme matches the html class before the module CSS lands', async ({
      page,
    }) => {
      let released = false;
      await page.route(
        (url) => url.pathname.endsWith('.css'),
        async (route) => {
          await new Promise((resolve) => setTimeout(resolve, CSS_HOLD_MS));
          released = true;
          await route.continue().catch(() => undefined);
        },
      );

      await page.goto('/sign-in', { waitUntil: 'commit' });
      // The head script sits before the body. Once the body exists and no stylesheet
      // has loaded, the class is set and the module CSS is still held.
      let reading: { dark: boolean; scheme: string; sheets: number } | undefined;
      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline) {
        // commit can return before the document element exists. Skip that sample.
        const sample = await page
          .evaluate(() => {
            const root = document.documentElement;
            if (!root) return null;
            return {
              body: document.body !== null,
              dark: root.classList.contains('dark'),
              scheme: getComputedStyle(root).colorScheme,
              sheets: document.styleSheets.length,
            };
          })
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
            // A commit can land before documentElement exists, and a navigation destroys the
            // context. Any other failure has to surface.
            const missingDocument =
              message.includes('documentElement') || message.includes("reading 'classList'");
            const destroyed = message.includes('Execution context was destroyed');
            if (missingDocument || destroyed) return null;
            throw error;
          });
        if (sample?.body && sample.sheets === 0) {
          reading = sample;
          break;
        }
        await page.waitForTimeout(50);
      }

      expect(reading, 'sampled the page while the stylesheet was still held').toBeDefined();
      expect(released).toBe(false);
      expect(reading?.sheets).toBe(0);
      expect(reading?.dark).toBe(scheme === 'dark');
      // dark class -> dark, no dark class -> light. "normal" is the bug.
      expect(reading?.scheme).toBe(reading?.dark ? 'dark' : 'light');
    });
  });
}
