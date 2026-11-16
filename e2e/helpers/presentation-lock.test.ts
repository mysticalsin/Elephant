import { describe, expect, it } from 'vitest';
import { presentationIsLocked } from './presentation-lock';

const attributes = (present: string[]) => (name: string) => present.includes(name);

describe('presentationIsLocked', () => {
  it('holds when the content attributes are set and the engine has no IDL properties', () => {
    expect(
      presentationIsLocked({
        hasAttribute: attributes(['disablepictureinpicture', 'disableremoteplayback']),
        disablePictureInPicture: undefined,
        disableRemotePlayback: undefined,
      }),
    ).toBe(true);
  });
});
