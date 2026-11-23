import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('pull request template', () => {
  it('names security/ and test/ as branch prefixes and mentions format:check', () => {
    const template = readFileSync(
      new URL('../../.github/pull_request_template.md', import.meta.url),
      'utf8',
    );
    const branch = template.split('\n').find((line) => line.includes('The branch is named'));
    expect(branch).toContain('`security/`');
    expect(branch).toContain('`test/`');
    expect(template).toContain('format:check');
  });
});
