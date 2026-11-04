import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { VERSION } from './index.js';

const rootPackageJson = JSON.parse(
  readFileSync(new URL('../../../package.json', import.meta.url), 'utf8'),
) as { version: string };

describe('@vision/core', () => {
  it('exports VERSION equal to the root package.json version', () => {
    expect(VERSION).toBe(rootPackageJson.version);
  });
});
