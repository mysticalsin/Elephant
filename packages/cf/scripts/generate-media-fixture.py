#!/usr/bin/env python
"""Regenerates the fake media pipeline's fixture (run offline; the output is committed).

Builds a 10 s, 864x480 source (three still cards with a sine tone), runs the real media service
(services/media) over it against a local directory instead of the Worker's storage endpoints, and keeps
the outputs: one 480p HLS rendition + master.m3u8, poster.jpg, the keyframes, one audio chunk and
analysis/media.json (whose OCR text includes "ACME Logistics" on frame 0).

  services/media/.venv/bin/python packages/cf/scripts/generate-media-fixture.py

Needs ffmpeg/ffprobe on PATH and the services/media virtualenv (its OCR models and Pillow).
Writes packages/cf/fixtures/media/** and packages/cf/src/media/fixture-data.ts (the same files, embedded
so the Worker can serve them without a filesystem).
"""

from __future__ import annotations

import base64
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[3]
CF = ROOT / "packages" / "cf"
OUT = CF / "fixtures" / "media"
BUNDLE = CF / "src" / "media" / "fixture-data.ts"
sys.path.insert(0, str(ROOT / "services" / "media"))

from vision_media.job import JobSpec, JobStatus, run_job  # noqa: E402

FIXTURE_PREFIX = "videos/fixture/versions/fixture/"
SOURCE_KEY = "videos/fixture/source/original.mp4"
# 864, not 854. 854 is the even 16:9 width of a 480p frame. libx264 stores it as 864 with a
# 10px right crop, and gst-libav 1.24 aborts on seek when the coded width and the cropped width
# disagree. A multiple of 16 has no crop, so a seek to 2s (a non-keyframe inside the first
# segment) does not kill the WebKit process. The transcode does the same rounding.
SIZE = (864, 480)
SECONDS_PER_CARD = 10 / 3
FONTS = [
    "/System/Library/Fonts/Supplemental/Arial Bold.ttf",
    "/Library/Fonts/Arial Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
CONTENT_TYPES = {
    ".m3u8": "application/vnd.apple.mpegurl",
    ".ts": "video/mp2t",
    ".jpg": "image/jpeg",
    ".mp3": "audio/mpeg",
    ".json": "application/json",
}


def font(size: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    for path in FONTS:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default(size)


def card(text: str, background: str, ink: str, path: Path) -> None:
    img = Image.new("RGB", SIZE, background)
    draw = ImageDraw.Draw(img)
    box = draw.textbbox((0, 0), text, font=font(72))
    draw.text(((SIZE[0] - box[2]) / 2, (SIZE[1] - box[3]) / 2 - box[1] / 2), text, fill=ink, font=font(72))
    img.save(path)


def build_source(work: Path) -> Path:
    cards = [
        ("ACME Logistics", "white", "black"),
        ("Quarterly results", "#2B0058", "white"),
        ("Thank you", "#F4F1F6", "#6600AE"),
    ]
    args: list[str] = []
    for i, (text, background, ink) in enumerate(cards):
        png = work / f"card{i}.png"
        card(text, background, ink, png)
        args += ["-loop", "1", "-framerate", "10", "-t", f"{SECONDS_PER_CARD:.3f}", "-i", str(png)]
    source = work / "source.mp4"
    subprocess.run(
        [
            "ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", *args,
            "-f", "lavfi", "-i", "sine=frequency=330:sample_rate=48000:duration=10",
            "-filter_complex", "[0:v][1:v][2:v]concat=n=3:v=1:a=0,format=yuv420p[v]",
            "-map", "[v]", "-map", "3:a", "-t", "10",
            "-c:v", "libx264", "-preset", "veryfast", "-crf", "30", "-g", "30",
            "-c:a", "aac", "-b:a", "48k", "-ac", "1", "-movflags", "+faststart", str(source),
        ],
        check=True,
    )
    return source


class DirStorage:
    """Just enough of vision_media.storage.StorageClient, over a local directory."""

    def __init__(self, root: Path) -> None:
        self.root = root

    def _path(self, key: str) -> Path:
        return self.root / key

    def exists(self, key: str) -> bool:
        return self._path(key).is_file()

    def get_bytes(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def download(self, key: str, dest: Path) -> None:
        shutil.copyfile(self._path(key), dest)

    def put_bytes(self, key: str, data: bytes, content_type: str = "") -> None:
        path = self._path(key)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)

    def put_file(self, key: str, path: Path, content_type: str = "") -> None:
        self.put_bytes(key, path.read_bytes())

    def close(self) -> None:
        pass


def main() -> None:
    with tempfile.TemporaryDirectory(prefix="media-fixture-") as tmp:
        work = Path(tmp)
        store = work / "store"
        storage = DirStorage(store)
        storage.put_bytes(SOURCE_KEY, build_source(work).read_bytes())
        status = JobStatus()
        spec = JobSpec("fixture", "fixture", SOURCE_KEY, FIXTURE_PREFIX, "http://unused.invalid", "unused")
        run_job(spec, status, work_root=work / "run", storage=storage)  # type: ignore[arg-type]
        if status.snapshot().get("state") != "done":
            raise SystemExit(f"media job failed: {status.snapshot()}")

        produced = store / FIXTURE_PREFIX
        if OUT.exists():
            shutil.rmtree(OUT)
        files = sorted(
            p for p in produced.rglob("*") if p.is_file() and not p.name.startswith(".")  # drop checkpoints
        )
        for path in files:
            dest = OUT / path.relative_to(produced)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, dest)

    media = json.loads((OUT / "analysis" / "media.json").read_text())
    text = " ".join(o["text"] for o in media["frames"][0]["ocr"])
    assert len(media["renditions"]) == 1 and media["renditions"][0]["height"] == 480, media["renditions"]
    assert len(media["frames"]) == 3 and len(media["audioChunks"]) == 1, (len(media["frames"]), len(media["audioChunks"]))
    assert "ACME" in text and "Logistics" in text, text

    write_bundle()
    total = sum(p.stat().st_size for p in OUT.rglob("*") if p.is_file())
    print(f"fixture: {len(list(OUT.rglob('*')))} entries, {total} bytes -> {OUT}")


def write_bundle() -> None:
    entries = sorted(p for p in OUT.rglob("*") if p.is_file())
    lines = [
        "// GENERATED by packages/cf/scripts/generate-media-fixture.py. Do not edit.",
        "// The same files as packages/cf/fixtures/media/, embedded because a Worker has no filesystem.",
        "",
        f"export const FIXTURE_PREFIX = {json.dumps(FIXTURE_PREFIX)};",
        "",
        "/** Path relative to the version prefix -> content type and base64 bytes. `analysis/media.json` is listed last. */",
        "export const FIXTURE_FILES: readonly { path: string; contentType: string; base64: string }[] = [",
    ]
    entries.sort(key=lambda p: (p.relative_to(OUT).as_posix() == "analysis/media.json", p.relative_to(OUT).as_posix()))
    for path in entries:
        rel = path.relative_to(OUT).as_posix()
        data = base64.b64encode(path.read_bytes()).decode()
        lines.append(
            f"  {{ path: {json.dumps(rel)}, contentType: {json.dumps(CONTENT_TYPES[path.suffix])}, base64: {json.dumps(data)} }},"
        )
    lines.append("];")
    BUNDLE.parent.mkdir(parents=True, exist_ok=True)
    BUNDLE.write_text("\n".join(lines) + "\n")


if __name__ == "__main__":
    main()
