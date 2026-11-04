// Imported first: Playwright reads PLAYWRIGHT_BROWSERS_PATH when it loads, so the cache inside the repo (the same one
// playwright.config.ts uses) must be set before it does.
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

process.env['PLAYWRIGHT_BROWSERS_PATH'] ??= join(
  fileURLToPath(new URL('.', import.meta.url)),
  '../../.cache/ms-playwright',
);
