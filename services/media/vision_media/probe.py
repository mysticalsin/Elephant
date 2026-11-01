"""ffprobe wrapper: decide whether an uploaded file is a video and describe it."""

from __future__ import annotations

import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Any

from .tools import SafeError, run_tool

PROBE_TIMEOUT_S = 120


class NotAVideo(SafeError):
    def __init__(self) -> None:
        super().__init__("not a video")


@dataclass(frozen=True)
class ProbeResult:
    duration_ms: int
    width: int  # displayed size, i.e. after applying rotation metadata
    height: int
    has_audio: bool
    video_index: int  # ffprobe stream index of the video stream to transcode
    audio_channels: int
    audio_duration_ms: int

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> ProbeResult:
        return cls(**data)


def _ms(seconds: object) -> int:
    try:
        return max(round(float(seconds) * 1000), 0)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0


def _rotation(stream: dict[str, Any]) -> int:
    for side in stream.get("side_data_list", []):
        if "rotation" in side:
            return int(float(side["rotation"]))
    return int(float(stream.get("tags", {}).get("rotate", 0)))


def probe(path: Path) -> ProbeResult:
    """Raise NotAVideo unless the file has a real video stream and a positive duration."""
    try:
        raw = run_tool(
            ["ffprobe", "-v", "error", "-print_format", "json", "-show_format", "-show_streams", str(path)],
            fail="not a video",
            timeout=PROBE_TIMEOUT_S,
        )
        meta = json.loads(raw)
    except (SafeError, json.JSONDecodeError) as exc:
        raise NotAVideo from exc

    streams = meta.get("streams", [])
    video = next(
        (
            s
            for s in streams
            if s.get("codec_type") == "video" and not s.get("disposition", {}).get("attached_pic")
        ),
        None,
    )
    if video is None or not video.get("width") or not video.get("height"):
        raise NotAVideo
    duration_ms = _ms(meta.get("format", {}).get("duration")) or _ms(video.get("duration"))
    if duration_ms <= 0:
        raise NotAVideo

    width, height = int(video["width"]), int(video["height"])
    if abs(_rotation(video)) % 180 == 90:
        width, height = height, width

    audio = next((s for s in streams if s.get("codec_type") == "audio"), None)
    return ProbeResult(
        duration_ms=duration_ms,
        width=width,
        height=height,
        has_audio=audio is not None,
        video_index=int(video["index"]),
        audio_channels=int(audio.get("channels", 2)) if audio else 0,
        audio_duration_ms=(_ms(audio.get("duration")) or duration_ms) if audio else 0,
    )
