# Decision record: pad ladder frames

- **Done when**: A new upload whose even picture is not a multiple of 16 stores `frame_cropping_flag` 0. The picture is padded, not scaled onto the grid. A file outside the output directory is not rewritten. A synthetic 854x480 upload is accepted in the UI and the ladder's H.264 rendition plays.
- **TEST COMMAND**: `npm test`
- **Plan debate skipped: not high-risk (media transcode only; no auth, migrations, or deletion)**
- **Features touched**: HLS ladder transcode, the fixture generator.

## Commits

- `87450ef` test: an upload ladder stores an H.264 crop. Red, on `scale=-2:{height}`.
- `d6cb565` fix: pad ladder frames onto the H.264 grid.
- `71a8cf4` test: the fixture generator publishes a cropped segment. Red.
- `e28f2e2` fix: re-encode fixture segments to 864 before publishing.
- Later docs commits record the gates, the assessment, and Prettier on the bug tables. The commit that adds this file records the QA run. It does not change the filter.

## QA

QA: PASS

- Command: `PLAYWRIGHT_BROWSERS_PATH=.cache/ms-playwright QA_OUT=/opt/cursor/artifacts node services/media/qa-odd-upload.mjs`
- Exit code: 0
- Path: `/opt/cursor/artifacts/pr13-upload.png` and `/opt/cursor/artifacts/pr13-playback.png`
- The clip is synthetic `testsrc2` at 854x480. The ladder printed `480p 864 480`. `frame_cropping_flag` was 0 on `seg_00000.ts`.
- The admin upload page accepted `odd-854x480.mp4` and showed Uploaded. The local e2e stack uses `MEDIA_PROVIDER=fake`, so the in-app player is not the ladder. The played H.264 is the ladder output of that same file, and the playhead moved.
