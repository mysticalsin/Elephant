/**
 * Whether a video element can be taken out of the player.
 * The player e2e reads these off the live element. The predicate stays free of the DOM
 * so the WebKit snapshot can be checked without a browser.
 */

/** What one video element exposes for Picture-in-Picture. */
export interface PictureInPictureLock {
  /** `HTMLVideoElement.disablePictureInPicture`. Undefined when the IDL property does not exist. */
  disablePictureInPicture: boolean | undefined;
  /** `getAttribute('disablepictureinpicture')`. `''` when the boolean attribute is set. */
  attribute: string | null;
  /** `typeof video.requestPictureInPicture === 'function'`. */
  requestPictureInPicture: boolean;
  /** `'pictureInPictureEnabled' in document`. */
  pictureInPictureEnabled: boolean;
  /** `webkitSupportsPresentationMode('picture-in-picture')` returned true. */
  webkitPresentationMode: boolean;
}

/** What one media element exposes for remote playback. */
export interface RemotePlaybackLock {
  /** `HTMLMediaElement.disableRemotePlayback`. Undefined when the IDL property does not exist. */
  disableRemotePlayback: boolean | undefined;
  /** `getAttribute('disableremoteplayback')`. `''` when the boolean attribute is set. */
  attribute: string | null;
  /** `'remote' in video`, the Remote Playback object. */
  remote: boolean;
}

/** True when this video cannot enter Picture-in-Picture. */
export function pictureInPictureBlocked(lock: PictureInPictureLock): boolean {
  return lock.disablePictureInPicture === true;
}

/** True when this video cannot be played on a remote device. */
export function remotePlaybackBlocked(lock: RemotePlaybackLock): boolean {
  return lock.disableRemotePlayback === true;
}
