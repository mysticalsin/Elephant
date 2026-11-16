/** What the download check reads off a video element. */
export interface PresentationSurface {
  hasAttribute(name: string): boolean;
  disablePictureInPicture: boolean | undefined;
  disableRemotePlayback: boolean | undefined;
}

/**
 * The check as it fails on WebKit today: it reads the IDL properties.
 * Those properties are not on WebKit's HTMLVideoElement, so both are
 * undefined and this returns false even when the content attributes are set.
 */
export function presentationIsLocked(video: PresentationSurface): boolean {
  return video.disablePictureInPicture === true && video.disableRemotePlayback === true;
}
