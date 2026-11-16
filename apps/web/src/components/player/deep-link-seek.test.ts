import { describe, expect, it } from 'vitest';
import { deepLinkSeekSeconds } from './deep-link-seek';

describe('deepLinkSeekSeconds', () => {
  it('seeks to a deep link that the playhead has not reached', () => {
    expect(deepLinkSeekSeconds(0, 4, true)).toBe(4);
    expect(deepLinkSeekSeconds(0, 2, true)).toBe(2);
  });

  it('does nothing without metadata, without a deep link, or once the playhead is there', () => {
    expect(deepLinkSeekSeconds(0, 4, false)).toBeNull();
    expect(deepLinkSeekSeconds(0, 0, true)).toBeNull();
    expect(deepLinkSeekSeconds(4, 4, true)).toBeNull();
    expect(deepLinkSeekSeconds(3.98, 4, true)).toBeNull();
  });
});
