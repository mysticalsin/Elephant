import { describe, expect, it } from 'vitest';
import { includesText } from './text';

describe('includesText', () => {
  it('matches a name when the query omits accents', () => {
    expect(includesText('QA José', 'jose')).toBe(true);
    expect(includesText('QA José', 'JOSÉ')).toBe(true);
    expect(includesText('Acme Logistics', 'logis')).toBe(true);
    expect(includesText('QA José', '  ')).toBe(true);
    expect(includesText('QA José', 'maria')).toBe(false);
  });
});
