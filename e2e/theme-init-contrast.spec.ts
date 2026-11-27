import { expect, test } from '@playwright/test';

/**
 * First paint while the module CSS is held.
 *
 * color-scheme "normal" is what a11y.spec.ts:242, :259 and :278 read on main
 * (Devin gate 989dea2b, 50/50 in all four browser/scheme cells).
 * #9e9eff on #ffffff is the dark-scheme link on the default white canvas, which
 * axe reports at a11y.spec.ts:259, share.spec.ts:338 and library.spec.ts:509.
 * Both have to be true before any stylesheet arrives.
 */
const CSS_HOLD_MS = 6_000;

/** Author tokens from tokens.css. The test compares the computed rgb form. */
const PAINT = {
  light: { background: 'rgb(244, 241, 246)', link: 'rgb(102, 0, 174)' },
  dark: { background: 'rgb(23, 18, 26)', link: 'rgb(201, 163, 240)' },
} as const;

function contrast(foreground: string, background: string): number {
  const lum = (value: string) => {
    const parts = value.match(/\d+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
    const lin = (channel: number) => {
      const c = channel / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * lin(parts[0] ?? 0) + 0.7152 * lin(parts[1] ?? 0) + 0.0722 * lin(parts[2] ?? 0);
  };
  const hi = Math.max(lum(foreground), lum(background));
  const lo = Math.min(lum(foreground), lum(background));
  return (hi + 0.05) / (lo + 0.05);
}

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`first paint colours (${scheme})`, () => {
    test.use({ colorScheme: scheme });

    test('author background and link colours are in the first paint', async ({ page }) => {
      await page.addInitScript(() => {
        document.addEventListener('securitypolicyviolation', (event) => {
          (window as unknown as { __csp?: string[] }).__csp ??= [];
          (window as unknown as { __csp: string[] }).__csp.push(event.violatedDirective);
        });
      });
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
      let reading:
        | {
            dark: boolean;
            scheme: string;
            sheets: number;
            background: string;
            link: string;
            csp: string[];
          }
        | undefined;
      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline) {
        const sample = await page
          .evaluate(() => {
            const root = document.documentElement;
            if (!root || !document.body) return null;
            let link = document.querySelector('a');
            if (!link) {
              link = document.createElement('a');
              link.href = '#first-paint';
              link.textContent = 'first paint';
              document.body.appendChild(link);
            }
            const linked = [...document.styleSheets].filter((sheet) => sheet.href).length;
            // A transparent root paints on the white canvas. That is the #ffffff axe reports.
            const painted = (color: string) => {
              const parts = color.match(/[\d.]+/g)?.map(Number) ?? [];
              const alpha = parts.length >= 4 ? parts[3] : 1;
              if (!alpha) return 'rgb(255, 255, 255)';
              return `rgb(${parts[0]}, ${parts[1]}, ${parts[2]})`;
            };
            return {
              body: true,
              dark: root.classList.contains('dark'),
              scheme: getComputedStyle(root).colorScheme,
              sheets: linked,
              background: painted(getComputedStyle(root).backgroundColor),
              link: painted(getComputedStyle(link).color),
              csp: (window as unknown as { __csp?: string[] }).__csp ?? [],
            };
          })
          .catch((error: unknown) => {
            const message = error instanceof Error ? error.message : String(error);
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
      expect(reading?.csp ?? []).toEqual([]);
      expect(reading?.dark).toBe(scheme === 'dark');
      const want = PAINT[scheme];
      const ratio = contrast(reading?.link ?? '', reading?.background ?? '');
      expect({
        scheme: reading?.scheme,
        background: reading?.background,
        link: reading?.link,
        contrast: Number(ratio.toFixed(2)),
      }).toEqual({
        scheme,
        background: want.background,
        link: want.link,
        contrast: Number(contrast(want.link, want.background).toFixed(2)),
      });
    });
  });
}
