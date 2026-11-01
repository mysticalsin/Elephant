"""Plain helpers shared by the test modules (generated media, constants)."""

from __future__ import annotations

import subprocess
from pathlib import Path

FIXTURE = Path(__file__).parent / "fixtures" / "sample.mp4"
STORAGE_TOKEN = "storage-token-for-tests"
MEDIA_SECRET = "media-secret-for-tests-0123456789"


def ffmpeg(*args: str) -> None:
    subprocess.run(
        ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", *args],
        check=True,
    )


def make_clip(
    path: Path,
    *,
    width: int = 1280,
    height: int = 720,
    seconds: int = 6,
    audio: str | None = "sine",
    audio_channels: int = 2,
) -> Path:
    """Generate a small H.264 test clip. `audio` is "sine" (music-like tone) or None (no audio stream)."""
    args = ["-f", "lavfi", "-i", f"testsrc2=size={width}x{height}:rate=15:duration={seconds}"]
    if audio:
        args += ["-f", "lavfi", "-i", f"sine=frequency=330:sample_rate=44100:duration={seconds}"]
    args += ["-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"]
    if audio:
        args += ["-c:a", "aac", "-ac", str(audio_channels)]
    ffmpeg(*args, str(path))
    return path


def ffprobe_json(path: Path | str) -> dict:
    import json

    out = subprocess.run(
        ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
        check=True, capture_output=True, text=True,
    ).stdout
    return json.loads(out)
