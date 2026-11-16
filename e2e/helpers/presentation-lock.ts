/** What the download check reads off a video element. */
export interface PresentationSurface {
  hasAttribute(name: string): boolean;
  disablePictureInPicture: boolean | undefined;
  disableRemotePlayback: boolean | undefined;
}

/** Whether this engine implements the reflected IDL properties. */
export interface PresentationIdl {
  pictureInPicture: boolean;
  remotePlayback: boolean;
}

/**
 * Picture-in-picture and remote playback are blocked when the content
 * attributes are present. Engines that reflect those attributes onto IDL
 * properties must report them true. An engine with no such properties
 * (WebKit 27.2) is still blocked: the attributes are set, and that build
 * has no requestPictureInPicture or webkitSetPresentationMode.
 */
export function presentationIsLocked(video: PresentationSurface, idl: PresentationIdl): boolean {
  const pipAttribute = video.hasAttribute('disablepictureinpicture');
  const remoteAttribute = video.hasAttribute('disableremoteplayback');
  const pipProperty = !idl.pictureInPicture || video.disablePictureInPicture === true;
  const remoteProperty = !idl.remotePlayback || video.disableRemotePlayback === true;
  return pipAttribute && remoteAttribute && pipProperty && remoteProperty;
}
