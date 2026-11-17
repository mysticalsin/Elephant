// Runs before `npm run e2e:ci`. Playwright's Linux WebKit 2370 decodes H.264 High with whichever
// GStreamer decoder is registered (avdec_h264 or openh264dec) and AAC-LC with avdec_aac or faad.
// Removing only gstreamer1.0-libav still plays. This check fails, before the servers start, when
// neither canPlayType nor Media Source reports the production codec (an empty plugin registry).
// It does not skip tests.
// The browser cache is the repo one from playwright.config.ts. The path has to be set before
// Playwright is imported: a static import would resolve the default cache first.
import { PRODUCTION_CODEC, webkitCodecFailure } from './helpers/webkit-codecs';

process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= new URL(
  '../.cache/ms-playwright',
  import.meta.url,
).pathname;

const { webkit } = await import('@playwright/test');

const browser = await webkit.launch().catch((err: unknown) => {
  const detail = err instanceof Error ? err.message : String(err);
  console.error(webkitCodecFailure({ canPlayType: '', mseSupported: false }));
  console.error(detail);
  process.exit(1);
});

try {
  const page = await browser.newPage();
  await page.goto('about:blank');
  const probe = await page.evaluate((codec: string) => {
    const video = document.createElement('video');
    const scope = globalThis as typeof globalThis & {
      ManagedMediaSource?: { isTypeSupported(type: string): boolean };
      MediaSource?: { isTypeSupported(type: string): boolean };
    };
    const mse = scope.ManagedMediaSource ?? scope.MediaSource;
    return {
      canPlayType: video.canPlayType(codec),
      mseSupported: typeof mse?.isTypeSupported === 'function' ? mse.isTypeSupported(codec) : false,
    };
  }, PRODUCTION_CODEC);
  const failure = webkitCodecFailure(probe);
  if (failure) {
    console.error(failure);
    process.exit(1);
  }
} finally {
  await browser.close();
}
