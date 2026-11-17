"""HLS ladder transcode, poster and audio chunk extraction."""

from __future__ import annotations

import json
import math
import re
from dataclasses import dataclass
from pathlib import Path

from .probe import ProbeResult
from .tools import SafeError, ffmpeg_cmd, ffprobe_cmd, grab_frame, run_tool, save_jpeg

# (height, target video bitrate in bit/s) -- Global Constraints: 1080p 5 Mbps, 720p 2.8 Mbps, 480p 1.2 Mbps.
LADDER: tuple[tuple[int, int], ...] = ((1080, 5_000_000), (720, 2_800_000), (480, 1_200_000))
SEGMENT_SECONDS = 6
AUDIO_BITRATE = "128k"
AUDIO_RATE = 48_000
POSTER_POSITION = 0.10
AUDIO_CHUNK_SECONDS = 600
AUDIO_CHUNK_BITRATE = "48k"
AUDIO_CHUNK_RATE = 16_000
_MIN_BITRATE = 150_000


@dataclass(frozen=True)
class Rendition:
    name: str
    width: int
    height: int
    bandwidth: int  # peak segment bit/s (audio included), per the HLS spec
    average_bandwidth: int
    codecs: str


@dataclass(frozen=True)
class AudioChunk:
    index: int
    start_ms: int
    end_ms: int
    path: Path


def coded_width(source_width: int, source_height: int, height: int) -> int:
    """Width of a rendition, in pixels, always a multiple of 16.

    libx264 stores any other width as the next multiple of 16 plus a crop rectangle. A 16:9
    frame at 480p is 854 wide, which is stored as 864 with a 10px right crop. gst-libav 1.24
    aborts on seek when the decoded frame reports the coded width and the caps still have the
    cropped one (`gst_ffmpegviddec_video_frame`). Rounding to the nearest multiple of 16
    keeps the two widths equal.
    """
    if source_width <= 0 or source_height <= 0:
        return 16
    raw = source_width * height / source_height
    return max(16, int(round(raw / 16.0)) * 16)


def plan_ladder(source_height: int) -> list[tuple[int, int]]:
    """Ladder steps for a source, never above its height. Below 480p: one step at the source height."""
    steps = [(h, b) for h, b in LADDER if h <= source_height]
    if steps:
        return steps
    height = source_height - source_height % 2  # libx264 + yuv420p need even dimensions
    lowest_height, lowest_bitrate = LADDER[-1]
    bitrate = round(lowest_bitrate * (height / lowest_height) ** 2, -3)
    return [(height, int(max(bitrate, _MIN_BITRATE)))]


def _encode_rendition(src: Path, info: ProbeResult, height: int, bitrate: int, out_dir: Path) -> None:
    out_dir.mkdir(parents=True, exist_ok=True)
    width = coded_width(info.width, info.height, height)
    cmd = ffmpeg_cmd("-i", str(src), "-map", f"0:{info.video_index}")
    # Pad after the fit so the coded picture is exactly width x height and the SPS has no crop.
    cmd += [
        "-vf",
        f"scale={width}:{height}:force_original_aspect_ratio=decrease,"
        f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2,setsar=1",
        "-c:v", "libx264", "-preset", "veryfast", "-profile:v", "high", "-pix_fmt", "yuv420p",
        "-b:v", str(bitrate), "-maxrate", str(int(bitrate * 1.1)), "-bufsize", str(bitrate * 2),
        # keyframes on the 6 s grid (identical across renditions) so segments cut cleanly
        "-force_key_frames", f"expr:gte(t,n_forced*{SEGMENT_SECONDS})", "-sc_threshold", "0",
    ]
    if info.has_audio:
        cmd += [
            "-map", "0:a:0", "-c:a", "aac", "-b:a", AUDIO_BITRATE, "-ar", str(AUDIO_RATE),
            "-ac", "1" if info.audio_channels == 1 else "2",
        ]
    cmd += [
        "-f", "hls", "-hls_time", str(SEGMENT_SECONDS), "-hls_playlist_type", "vod",
        "-hls_segment_type", "mpegts", "-hls_segment_filename", str(out_dir / "seg_%05d.ts"),
        str(out_dir / "index.m3u8"),
    ]
    run_tool(cmd, fail="transcode failed")


def _measure(playlist: Path, out_dir: Path) -> tuple[int, int]:
    """(peak, average) bit/s over the playlist's segments."""
    text = playlist.read_text()
    pairs = re.findall(r"#EXTINF:([\d.]+),\s*\n(\S+)", text)
    if not pairs:
        raise SafeError("transcode failed")
    rates, total_bits, total_seconds = [], 0.0, 0.0
    for duration, name in pairs:
        seconds = float(duration)
        bits = (out_dir / name).stat().st_size * 8
        rates.append(bits / seconds)
        total_bits += bits
        total_seconds += seconds
    return math.ceil(max(rates)), math.ceil(total_bits / total_seconds)


def _describe(out_dir: Path, has_audio: bool) -> tuple[int, int, str]:
    """(width, height, CODECS) of an encoded rendition, read back from its first segment."""
    meta = json.loads(
        run_tool(
            ffprobe_cmd("-print_format", "json", "-show_streams", str(out_dir / "seg_00000.ts")),
            fail="transcode failed",
            timeout=60,
        )
    )
    video = next(s for s in meta["streams"] if s["codec_type"] == "video")
    codecs = f"avc1.6400{int(video['level']):02X}"  # High profile, no constraint flags, level_idc
    if has_audio:
        codecs += ",mp4a.40.2"
    return int(video["width"]), int(video["height"]), codecs


def transcode_hls(src: Path, info: ProbeResult, hls_dir: Path) -> list[Rendition]:
    """Write hls_dir/{name}/index.m3u8 + seg_%05d.ts per rendition and hls_dir/master.m3u8."""
    renditions: list[Rendition] = []
    for height, bitrate in plan_ladder(info.height):
        out_dir = hls_dir / f"{height}p"
        _encode_rendition(src, info, height, bitrate, out_dir)
        peak, average = _measure(out_dir / "index.m3u8", out_dir)
        width, actual_height, codecs = _describe(out_dir, info.has_audio)
        renditions.append(Rendition(f"{height}p", width, actual_height, peak, average, codecs))

    lines = ["#EXTM3U", "#EXT-X-VERSION:3"]
    for r in renditions:
        lines.append(
            f"#EXT-X-STREAM-INF:BANDWIDTH={r.bandwidth},AVERAGE-BANDWIDTH={r.average_bandwidth},"
            f'RESOLUTION={r.width}x{r.height},CODECS="{r.codecs}"'
        )
        lines.append(f"{r.name}/index.m3u8")
    (hls_dir / "master.m3u8").write_text("\n".join(lines) + "\n")
    return renditions


def extract_poster(src: Path, info: ProbeResult, dest: Path) -> None:
    """JPEG q85 of the frame at 10 % of the duration, 1280 px wide (source width if smaller)."""
    img = grab_frame(src, info.duration_ms / 1000 * POSTER_POSITION)
    if img is None:
        raise SafeError("poster extraction failed")
    save_jpeg(img, dest)


def extract_audio_chunks(
    src: Path, info: ProbeResult, out_dir: Path, chunk_seconds: int = AUDIO_CHUNK_SECONDS
) -> list[AudioChunk]:
    """16 kHz mono 48 kbps MP3 chunks, named {n}.mp3 from 0. No audio stream -> no chunks."""
    if not info.has_audio:
        return []
    out_dir.mkdir(parents=True, exist_ok=True)
    chunk_ms = chunk_seconds * 1000
    chunks: list[AudioChunk] = []
    for index in range(math.ceil(info.audio_duration_ms / chunk_ms)):
        start_ms = index * chunk_ms
        path = out_dir / f"{index}.mp3"
        run_tool(
            ffmpeg_cmd(
                "-ss", f"{start_ms / 1000:.3f}", "-t", str(chunk_seconds), "-i", str(src),
                "-map", "0:a:0", "-vn", "-ac", "1", "-ar", str(AUDIO_CHUNK_RATE),
                "-c:a", "libmp3lame", "-b:a", AUDIO_CHUNK_BITRATE, str(path),
            ),
            fail="audio extraction failed",
        )
        chunks.append(AudioChunk(index, start_ms, min(start_ms + chunk_ms, info.audio_duration_ms), path))
    return chunks
