import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { violationsInSource, violationsInTree } from './skip-gate.ts';

const repo = join(dirname(fileURLToPath(import.meta.url)), '../..');
const script = join(repo, 'scripts/checks/skip-gate.ts');

const bareSkip = `it.skip('adds a row', () => {});\n`;
const bareXfail = `@pytest.mark.xfail\ndef test_row():\n    assert False\n`;
const foreignReason = `pytest.xfail("flaky on CI")\n`;
const expectedFailure = `it.fails('known', () => {});\n`;
const allowedShot = `test.skip(!process.env['SCREENSHOTS'], 'set SCREENSHOTS=1 to refresh the review screenshots');\n`;
const allowedFfmpeg = `pytest.skip("ffmpeg/ffprobe not on PATH")\n`;
const allowedXfail = `@pytest.mark.xfail(reason="ffmpeg/ffprobe not on PATH")\ndef test_row():\n    assert False\n`;
const mentioned = `it('names the ban', () => {\n  expect(note).toContain('it.skip');\n});\n// it.skip('adds a row', () => {});\n`;
const multiline = `test.skip(\n  !process.env['SCREENSHOTS'],\n  'set SCREENSHOTS=1 to refresh the review screenshots',\n);\n`;

describe('skip gate', () => {
  it('fails a skip that has no allowed reason', () => {
    expect(violationsInSource('sample.test.ts', bareSkip)).toEqual([
      { file: 'sample.test.ts', line: 1, kind: 'skip' },
    ]);
  });

  it('fails an xfail that has no allowed reason', () => {
    expect(violationsInSource('test_row.py', bareXfail)).toEqual([
      { file: 'test_row.py', line: 1, kind: 'xfail' },
    ]);
  });

  it('fails an xfail whose reason is not allowed', () => {
    expect(violationsInSource('test_row.py', foreignReason)).toEqual([
      { file: 'test_row.py', line: 1, kind: 'xfail' },
    ]);
  });

  it('fails a vitest expected failure without an allowed reason', () => {
    expect(violationsInSource('sample.test.ts', expectedFailure)).toEqual([
      { file: 'sample.test.ts', line: 1, kind: 'xfail' },
    ]);
  });

  it('allows the screenshot skip reason', () => {
    expect(violationsInSource('e2e/screenshots.spec.ts', allowedShot)).toEqual([]);
  });

  it('allows the ffmpeg skip reason', () => {
    expect(violationsInSource('test_transcode.py', allowedFfmpeg)).toEqual([]);
  });

  it('allows an xfail only when the reason is allowed', () => {
    expect(violationsInSource('test_row.py', allowedXfail)).toEqual([]);
  });

  it('ignores a skip that is only mentioned or commented', () => {
    expect(violationsInSource('mention.test.ts', mentioned)).toEqual([]);
  });

  it('allows a reason written on a following line', () => {
    expect(violationsInSource('shot.spec.ts', multiline)).toEqual([]);
  });

  it('reports a bare skip in a tree and leaves an allowed skip out', () => {
    const root = mkdtempSync(join(tmpdir(), 'skip-gate-'));
    try {
      mkdirSync(join(root, 'nested'));
      writeFileSync(join(root, 'nested', 'sample.test.ts'), bareSkip);
      writeFileSync(join(root, 'ok.spec.ts'), allowedShot);
      expect(violationsInTree(root)).toEqual([
        { file: 'nested/sample.test.ts', line: 1, kind: 'skip' },
      ]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('the script exits 1 when a tree has a bare skip', () => {
    const root = mkdtempSync(join(tmpdir(), 'skip-gate-'));
    try {
      writeFileSync(join(root, 'sample.test.ts'), bareSkip);
      const result = spawnSync(process.execPath, ['--import', 'tsx', script, root], {
        cwd: repo,
        encoding: 'utf8',
      });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('sample.test.ts:1: skip without an allowed reason');
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('the repository has no skip or xfail without an allowed reason', () => {
    expect(violationsInTree(repo)).toEqual([]);
  });
});
