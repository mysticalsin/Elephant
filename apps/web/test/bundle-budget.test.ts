import { execFile } from 'node:child_process';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const webRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = path.resolve(webRoot, '../../node_modules/.bin/vite');

/**
 * Budgets from the production build. The shell must not preload the shared
 * packages/core chunk (Rolldown names it src-*.js), and hls.js must be its own
 * chunk rather than part of the player.
 */
describe('bundle budget', () => {
  let outDir = '';

  beforeAll(async () => {
    outDir = await mkdtemp(path.join(tmpdir(), 'vision-budget-'));
    try {
      await execFileAsync(viteBin, ['build', '--outDir', outDir, '--emptyOutDir'], {
        cwd: webRoot,
      });
    } catch (err) {
      const failure = err as { stderr?: Buffer; stdout?: Buffer };
      const detail = failure.stderr?.toString() || failure.stdout?.toString() || String(err);
      throw new Error(detail, { cause: err });
    }
  }, 60_000);

  afterAll(async () => {
    if (outDir) await rm(outDir, { recursive: true, force: true });
  });

  async function asset(name: string): Promise<Buffer> {
    return readFile(path.join(outDir, 'assets', name));
  }

  it('does not modulepreload the core chunk, and the entry does not import it', async () => {
    const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
    const preloads = [...html.matchAll(/rel="modulepreload"[^>]*href="([^"]+)"/g)].map(
      (match) => match[1] ?? '',
    );
    expect(preloads.length).toBeGreaterThan(0);
    for (const href of preloads) {
      const body = await readFile(path.join(outDir, href.replace(/^\//, '')));
      expect(body.includes('service_line'), href).toBe(false);
      expect(href.includes('/src-'), href).toBe(false);
    }
    const entryHref = html.match(/<script type="module"[^>]*src="([^"]+)"/)?.[1];
    expect(entryHref).toBeTruthy();
    const entry = await readFile(path.join(outDir, entryHref!.replace(/^\//, '')), 'utf8');
    expect(entry.includes('from"./src-')).toBe(false);
  });

  it('splits hls.js out of the player and keeps pdfjs in its own chunk', async () => {
    const names = await readdir(path.join(outDir, 'assets'));
    const hls = names.find((name) => /^hls-.*\.js$/.test(name));
    const player = names.find((name) => /^VisionPlayer-.*\.js$/.test(name));
    const pdfjs = names.find((name) => /^pdfjs-.*\.js$/.test(name));
    expect(hls).toBeTruthy();
    expect(player).toBeTruthy();
    expect(pdfjs).toBeTruthy();

    const hlsBytes = await asset(hls!);
    const playerBytes = await asset(player!);
    const pdfBytes = await asset(pdfjs!);
    expect(hlsBytes.includes('hls.js')).toBe(true);
    expect(playerBytes.includes('hls.js')).toBe(false);
    expect(gzipSync(hlsBytes).length).toBeGreaterThan(50_000);
    expect(gzipSync(hlsBytes).length).toBeLessThan(250_000);
    expect(gzipSync(playerBytes).length).toBeLessThan(40_000);
    expect(pdfBytes.length).toBeGreaterThan(1_000_000);
  });
});
