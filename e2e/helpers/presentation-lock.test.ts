import { describe, expect, it } from 'vitest';
import { presentationIsLocked, type PresentationSurface } from './presentation-lock';

const attributes = (present: string[]) => (name: string) => present.includes(name);

const webkit: PresentationSurface = {
  hasAttribute: attributes(['disablepictureinpicture', 'disableremoteplayback']),
  disablePictureInPicture: undefined,
  disableRemotePlayback: undefined,
};

describe('presentationIsLocked', () => {
  it('holds when the content attributes are set and the engine has no IDL properties', () => {
    expect(presentationIsLocked(webkit, { pictureInPicture: false, remotePlayback: false })).toBe(
      true,
    );
  });

  it('holds on an engine that reflects the attributes onto IDL properties', () => {
    expect(
      presentationIsLocked(
        {
          hasAttribute: webkit.hasAttribute,
          disablePictureInPicture: true,
          disableRemotePlayback: true,
        },
        { pictureInPicture: true, remotePlayback: true },
      ),
    ).toBe(true);
  });

  it('does not hold when an engine that has the properties leaves one false', () => {
    expect(
      presentationIsLocked(
        { ...webkit, disablePictureInPicture: false, disableRemotePlayback: true },
        { pictureInPicture: true, remotePlayback: true },
      ),
    ).toBe(false);
  });

  it('does not hold when a content attribute is missing', () => {
    expect(
      presentationIsLocked(
        {
          hasAttribute: attributes(['disableremoteplayback']),
          disablePictureInPicture: true,
          disableRemotePlayback: true,
        },
        { pictureInPicture: true, remotePlayback: true },
      ),
    ).toBe(false);
  });
});
