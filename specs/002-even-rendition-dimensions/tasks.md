# Tasks: Even rendition dimensions

**Input**: Design documents from `/specs/002-even-rendition-dimensions/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md

## Phase 1: Proof the ladder stores a crop

- [x] T001 Add `test_upload_ladder_stores_no_h264_crop` on synthetic media only, and run it while `scale=-2` is still the filter. It fails because `frame_cropping_flag` is 1. Commit that failure before changing the filter.

## Phase 2: Pad, do not scale

- [x] T002 Add `picture_size` and `coded_size` and switch `_encode_rendition` to scale to the even picture, pad onto the 16-pixel grid, and set the sample aspect to 1:1.
- [x] T003 Update the coded-size expectations that change: 1080p is 1920x1088, 480p of 16:9 is 864x480, a 360p source is 640x368, a rotated 480p is 272x480. Lock the 6 percent frame-aspect bound and the "pad up, never shrink" cases (854 stays a picture of 854 and codes as 864, not 848).
- [x] T004 Add `test_transcode_does_not_rewrite_an_existing_file` so a sibling file is byte-identical after a transcode.

## Phase 2b: The fixture generator

- [x] T006 Show that `generate-media-fixture.py` copies an 854-wide segment, `frame_cropping_flag` 1, over an uncropped fixture. Commit that failure first.
- [x] T007 Re-encode each segment with `scale=864:480`, `setsar=1`, audio copy and the original timestamps, and exit before replacing the fixture if the crop flag is still set. Do not regenerate the committed fixture bytes.

## Phase 3: Check

- [x] T005 Run the gates once and record them. Typecheck, lint, npm test and pytest pass. `format:check` fails on `PrivacyNotice.tsx`, which this branch does not change and which already fails on main. `e2e:ci` is 473 passed, 74 skipped, 1 failed, 7 did not run: the failure is WebKit `e2e/player.spec.ts` expecting `disablePictureInPicture`, which main's player does not set. `security:attack` exits 2 at `attack-tests.ts:2305` (`includes` on a missing field), the crash main already has. `e2e/deep-link-inflight.spec.ts` is not on main, so this branch has no deep-link loop to run. None of those reds is the ladder.

## Notes

- T001 is the red commit. T002 through T004 land together once T001 is on the branch.
- No task rewrites stored objects or the browser fixture. If one had to, stop.
