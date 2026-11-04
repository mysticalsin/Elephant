"""Subprocess and image helpers shared by the media phases."""

from __future__ import annotations

import io
import logging
import subprocess
from pathlib import Path

from PIL import Image

log = logging.getLogger("vision_media")

JPEG_QUALITY = 85
MAX_FRAME_WIDTH = 1280
_STDERR_TAIL = 2000


class SafeError(Exception):
    """An error whose message is safe to show to API callers (no paths, URLs or secrets)."""


def run_tool(cmd: list[str], *, fail: str, timeout: float | None = None) -> bytes:
    """Run an external tool, return stdout. On failure log the stderr tail and raise SafeError(fail)."""
    try:
        proc = subprocess.run(cmd, capture_output=True, timeout=timeout, check=False)
    except subprocess.TimeoutExpired as exc:
        log.warning("%s timed out after %ss", cmd[0], timeout)
        raise SafeError(fail) from exc
    if proc.returncode != 0:
        log.warning("%s exited %s: %s", cmd[0], proc.returncode, proc.stderr[-_STDERR_TAIL:].decode("utf-8", "replace"))
        raise SafeError(fail)
    return proc.stdout


# Uploaded media is untrusted: never let a container or playlist make ffmpeg/ffprobe open network (or other) protocols.
PROTOCOL_WHITELIST = ["-protocol_whitelist", "file,pipe"]


def ffmpeg_cmd(*args: str) -> list[str]:
    return ["ffmpeg", "-hide_banner", "-loglevel", "error", "-nostdin", "-y", *PROTOCOL_WHITELIST, *args]


def ffprobe_cmd(*args: str) -> list[str]:
    return ["ffprobe", "-v", "error", *PROTOCOL_WHITELIST, *args]


def grab_frame(src: Path, seconds: float) -> Image.Image | None:
    """Decode one frame at `seconds` (auto-rotated), scaled down to at most 1280 px wide (never up).

    Returns None when there is no frame at that position (e.g. at or past the end of the stream).
    """
    png = run_tool(
        ffmpeg_cmd(
            "-ss", f"{max(seconds, 0):.3f}", "-i", str(src), "-frames:v", "1",
            "-vf", f"scale='min({MAX_FRAME_WIDTH},iw)':-2", "-f", "image2pipe", "-vcodec", "png", "-",
        ),
        fail="frame extraction failed",
        timeout=120,
    )
    if not png:
        return None
    img = Image.open(io.BytesIO(png))
    img.load()
    return img.convert("RGB")


def save_jpeg(img: Image.Image, dest: Path) -> None:
    img.save(dest, format="JPEG", quality=JPEG_QUALITY)
