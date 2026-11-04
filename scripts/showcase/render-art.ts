// Renders the README art from its sources in docs/readme/src to PNG (`node --import tsx scripts/showcase/render-art.ts`):
// banner.html becomes banner.png (1600 x 520), and each *.svg diagram becomes a PNG at twice its size.
import './env.ts';
import { mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '../..');
const src = join(root, 'docs/readme/src');
const out = join(root, 'docs/readme');
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
try {
  const banner = await browser.newPage({ viewport: { width: 1600, height: 520 } });
  await banner.goto(`file://${join(src, 'banner.html')}`);
  await banner.screenshot({ path: join(out, 'banner.png'), type: 'png' });
  await banner.close();

  for (const name of readdirSync(src).filter((n) => n.endsWith('.svg'))) {
    const svg = readFileSync(join(src, name), 'utf8');
    const [, w, h] = /viewBox="0 0 (\d+) (\d+)"/.exec(svg) ?? [];
    const page = await browser.newPage({
      viewport: { width: Number(w), height: Number(h) },
      deviceScaleFactor: 2,
    });
    await page.goto(`file://${join(src, name)}`);
    await page.screenshot({
      path: join(out, name.replace(/\.svg$/, '.png')),
      type: 'png',
      omitBackground: true,
    });
    await page.close();
  }
} finally {
  await browser.close();
}
