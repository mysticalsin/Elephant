# Contract: playback capability gate

The gate decides whether a browser check that waits for the Play control is allowed to run.

## Input

A snapshot taken in that browser:

- `nativeHls`: true when `HTMLVideoElement.canPlayType('application/vnd.apple.mpegurl')` is not `''`.
- `mseBaseline`: true when ManagedMediaSource, else MediaSource, else WebKitMediaSource, has `isTypeSupported` true for any of:
  - `video/mp4; codecs="avc1.42E01E,mp4a.40.2"`
  - `video/mp4; codecs="av01.0.01M.08"`
  - `video/mp4; codecs="vp09.00.50.08"`
  - `audio/mp4; codecs="mp4a.40.2"`
  - `audio/mp4; codecs="fLaC"`

## Output

- `supported = nativeHls OR mseBaseline`.
- When `supported` is true, the check runs. This is the Chromium result on this machine (`mseBaseline` true).
- When `supported` is false, the check is skipped with a reason that states all of the following:
  - Playwright WebKit on Linux does not support the library HLS fixture codecs `avc1.640016` and `mp4a.40.2`.
  - `MediaSource.isTypeSupported` and `ManagedMediaSource.isTypeSupported` are false for the H.264, AAC, VP9, AV1, and FLAC types hls.js requires, and `canPlayType('application/vnd.apple.mpegurl')` is empty, so the player shows "This browser cannot play the video".
  - A minimal page of the same fixture does not play (the renderer crashes on `video.src`, and hls.js reports `manifestIncompatibleCodecsError` for `avc1.640016,mp4a.40.2`).
  - Theora/Ogg is the only advertised type and cannot exercise HLS playback, so the fixture is not replaced.
  - Chromium plays the same fixture and is not skipped.

## Out of scope for the gate

Checks that never wait for the Play control. They run in every browser.
