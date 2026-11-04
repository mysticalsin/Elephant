#!/usr/bin/env bash
# Builds tests/fixtures/sample.mp4: a 40 s 1080p clip used by the media-service tests.
#
#   0-10 s   banner "ACME Logistics — Invoice Automation"
#   20-30 s  banner "Quarterly results"
#   30-40 s  inverted picture (a hard visual change so keyframe dedupe keeps a distinct frame)
#   audio    macOS `say` narration, padded with silence to 40 s (sine tone when `say` is missing)
#
# The banners are rendered to PNG with Pillow and overlaid, because many ffmpeg builds
# (including Homebrew-less static ones) ship without the drawtext filter / libfreetype.
# Usage: make_fixture.sh [output.mp4]   (env PYTHON overrides the interpreter that has Pillow)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="${1:-$HERE/sample.mp4}"
PYTHON="${PYTHON:-$HERE/../../.venv/bin/python}"
[ -x "$PYTHON" ] || PYTHON="$(command -v python3)"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/vision-fixture.XXXXXX")"
trap 'rm -rf "$WORK"' EXIT

"$PYTHON" - "$WORK" <<'PY'
import sys
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

work = Path(sys.argv[1])
FONTS = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]


def load_font(size: int):
    for path in FONTS:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)


def banner(text: str, name: str) -> None:
    img = Image.new("RGB", (1920, 220), "white")
    draw = ImageDraw.Draw(img)
    font = load_font(104)
    box = draw.textbbox((0, 0), text, font=font)
    draw.text(((1920 - box[2]) / 2, (220 - box[3]) / 2 - box[1] / 2), text, fill="black", font=font)
    img.save(work / name)


banner("ACME Logistics — Invoice Automation", "acme.png")
banner("Quarterly results", "quarterly.png")
PY

# `say` can exit 0 yet write an empty file (sandboxed shells, no speech service): verify it.
SPEECH=0
if command -v say >/dev/null 2>&1 && say -o "$WORK/voice.aiff" "This demo shows how ACME Logistics automated invoice matching" 2>/dev/null; then
  DUR="$(ffprobe -v error -show_entries format=duration -of csv=p=0 "$WORK/voice.aiff" 2>/dev/null || true)"
  if [ -n "$DUR" ] && [ "$DUR" != "N/A" ] && awk "BEGIN{exit !($DUR > 1.0)}"; then SPEECH=1; fi
fi
if [ "$SPEECH" = 1 ]; then
  AUDIO=(-i "$WORK/voice.aiff")
  AFILTER="apad,atrim=0:40,aresample=48000"
else
  echo "warning: no usable speech from say; falling back to a sine tone" >&2
  AUDIO=(-f lavfi -i "sine=frequency=440:sample_rate=48000")
  AFILTER="atrim=0:40"
fi

ffmpeg -hide_banner -loglevel error -y \
  -f lavfi -i "testsrc2=size=1920x1080:rate=10:duration=40" \
  -loop 1 -framerate 10 -i "$WORK/acme.png" \
  -loop 1 -framerate 10 -i "$WORK/quarterly.png" \
  "${AUDIO[@]}" \
  -filter_complex "[0:v]negate=enable='gte(t,30)'[bg];\
[bg][1:v]overlay=0:430:enable='between(t,0,10)'[a];\
[a][2:v]overlay=0:430:enable='between(t,20,30)',format=yuv420p[v];\
[3:a]${AFILTER},aformat=channel_layouts=mono[a]" \
  -map "[v]" -map "[a]" -t 40 \
  -c:v libx264 -preset veryfast -crf 34 -g 30 -maxrate 450k -bufsize 900k -profile:v high \
  -c:a aac -b:a 48k -ar 48000 -ac 1 -movflags +faststart \
  "$OUT"

ls -l "$OUT"
