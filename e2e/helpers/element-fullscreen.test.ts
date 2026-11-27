import { describe, expect, it } from 'vitest';
import { elementFullscreenShimInstalled, installElementFullscreenShim } from './element-fullscreen';

// Playwright reads PLAYWRIGHT_BROWSERS_PATH when it loads. Set the repo cache first.
// A static import would resolve ~/.cache/ms-playwright before this assignment.
// If WebKit is not installed, launch throws and these tests fail. They do not skip.
process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= new URL(
  '../../.cache/ms-playwright',
  import.meta.url,
).pathname;

const { webkit } = await import('@playwright/test');

/**
 * The stand-in must not replace a fullscreen the browser already granted.
 * A fulfilled call that fullscreens some other element is success. Take over only when
 * the call is missing, throws, rejects, or leaves fullscreen empty.
 */
async function withNativeFullscreen(kind: 'other' | 'empty' | 'reject') {
  const browser = await webkit.launch();
  const page = await browser.newPage();
  await page.addInitScript((mode: string) => {
    Element.prototype.requestFullscreen = function requestFullscreen() {
      if (mode === 'reject') return Promise.reject(new DOMException('no', 'NotSupportedError'));
      if (mode === 'other') {
        const other = document.createElement('div');
        other.id = 'other';
        document.documentElement.appendChild(other);
        Object.defineProperty(document, 'fullscreenElement', {
          configurable: true,
          get: () => other,
        });
      }
      return Promise.resolve();
    };
  }, kind);
  await installElementFullscreenShim(page);
  await page.goto('data:text/html,<div id="box"></div>');
  await page.evaluate(async () => {
    const box = document.getElementById('box');
    if (!(box instanceof HTMLElement)) throw new Error('missing box');
    await box.requestFullscreen();
  });
  const flag = await elementFullscreenShimInstalled(page);
  const id = await page.evaluate(() =>
    document.fullscreenElement instanceof Element ? document.fullscreenElement.id : '',
  );
  await browser.close();
  return { flag, id };
}

describe('element fullscreen stand-in', () => {
  it('leaves a different element the browser fullscreened', async () => {
    const { flag, id } = await withNativeFullscreen('other');
    expect(flag).toBe(false);
    expect(id).toBe('other');
  });

  it('takes over when the browser fulfills the call and leaves fullscreen empty', async () => {
    const { flag, id } = await withNativeFullscreen('empty');
    expect(flag).toBe(true);
    expect(id).toBe('box');
  });

  it('takes over when the browser rejects the call', async () => {
    const { flag, id } = await withNativeFullscreen('reject');
    expect(flag).toBe(true);
    expect(id).toBe('box');
  });
});
