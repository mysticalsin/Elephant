import re
from pathlib import Path

import pytest
from PIL import Image

from helpers import ffmpeg, ffprobe_json, make_clip
from vision_media.probe import probe
from vision_media.transcode import (
    coded_width,
    extract_audio_chunks,
    extract_poster,
    plan_ladder,
    transcode_hls,
)

# ---- ladder planning (pure) ------------------------------------------------------------

def test_coded_width_is_a_multiple_of_16():
    assert coded_width(1920, 1080, 480) == 848
    assert coded_width(1920, 1080, 720) == 1280
    assert coded_width(1920, 1080, 1080) == 1920
    assert coded_width(864, 480, 480) == 864
    assert coded_width(854, 480, 480) == 848
    assert coded_width(360, 640, 480) == 272


@pytest.mark.parametrize(
    ("source_height", "expected"),
    [
        (2160, [(1080, 5_000_000), (720, 2_800_000), (480, 1_200_000)]),
        (1080, [(1080, 5_000_000), (720, 2_800_000), (480, 1_200_000)]),
        (1000, [(720, 2_800_000), (480, 1_200_000)]),
        (720, [(720, 2_800_000), (480, 1_200_000)]),
        (600, [(480, 1_200_000)]),
        (480, [(480, 1_200_000)]),
    ],
)
def test_ladder_never_upscales(source_height: int, expected: list[tuple[int, int]]):
    assert plan_ladder(source_height) == expected


def test_ladder_below_480_is_a_single_rendition_at_source_height():
    assert [h for h, _ in plan_ladder(360)] == [360]
    assert [h for h, _ in plan_ladder(240)] == [240]
    # libx264 + yuv420p need even dimensions
    assert [h for h, _ in plan_ladder(361)] == [360]
    assert plan_ladder(360)[0][1] < 1_200_000


# ---- fixture: full 1080p ladder -------------------------------------------------------

@pytest.fixture(scope="module")
def fixture_hls(sample_video: Path, tmp_path_factory: pytest.TempPathFactory):
    out = tmp_path_factory.mktemp("hls_fixture")
    info = probe(sample_video)
    renditions = transcode_hls(sample_video, info, out / "hls")
    return info, renditions, out / "hls"


def test_fixture_yields_three_renditions_and_master(fixture_hls):
    _, renditions, hls = fixture_hls
    assert [r.name for r in renditions] == ["1080p", "720p", "480p"]
    # 480p is 848, not 854: the width is rounded to a multiple of 16 so the stream has no crop.
    assert [(r.width, r.height) for r in renditions] == [(1920, 1080), (1280, 720), (848, 480)]
    for r in renditions:
        playlist = (hls / r.name / "index.m3u8").read_text()
        assert "#EXT-X-PLAYLIST-TYPE:VOD" in playlist
        assert "#EXT-X-ENDLIST" in playlist
        assert (hls / r.name / "seg_00000.ts").exists()
        assert "seg_00000.ts" in playlist

    master = (hls / "master.m3u8").read_text()
    assert master.startswith("#EXTM3U")
    lines = [ln for ln in master.splitlines() if ln.startswith("#EXT-X-STREAM-INF")]
    assert len(lines) == 3
    for line, r in zip(lines, renditions, strict=True):
        assert f"BANDWIDTH={r.bandwidth}" in line
        assert f"AVERAGE-BANDWIDTH={r.average_bandwidth}" in line
        assert f"RESOLUTION={r.width}x{r.height}" in line
        assert re.search(r'CODECS="avc1\.6400[0-9A-F]{2},mp4a\.40\.2"', line)
        assert r.bandwidth >= r.average_bandwidth > 0
    for r in renditions:
        assert f"\n{r.name}/index.m3u8" in master


def test_fixture_renditions_are_h264_high_aac_with_aligned_6s_segments(fixture_hls):
    _, renditions, hls = fixture_hls
    for r in renditions:
        meta = ffprobe_json(hls / r.name / "seg_00000.ts")
        video = next(s for s in meta["streams"] if s["codec_type"] == "video")
        audio = next(s for s in meta["streams"] if s["codec_type"] == "audio")
        assert (video["codec_name"], video["profile"], video["pix_fmt"]) == ("h264", "High", "yuv420p")
        assert video["height"] == r.height
        assert (audio["codec_name"], int(audio["sample_rate"])) == ("aac", 48000)
        assert audio["channels"] == 1  # the fixture narration is mono
        durations = [float(d) for d in re.findall(r"#EXTINF:([\d.]+),", (hls / r.name / "index.m3u8").read_text())]
        assert len(durations) == 7  # 40 s / 6 s
        assert all(d == pytest.approx(6.0, abs=0.15) for d in durations[:-1])
        assert sum(durations) == pytest.approx(40.0, abs=0.5)


# ---- no-upscale + no-audio on generated inputs -------------------------------------

def test_720p_source_has_no_1080p_rendition(clip_720p: Path, tmp_path: Path):
    renditions = transcode_hls(clip_720p, probe(clip_720p), tmp_path / "hls")
    assert [r.name for r in renditions] == ["720p", "480p"]
    master = (tmp_path / "hls" / "master.m3u8").read_text()
    assert "1920x1080" not in master
    assert not (tmp_path / "hls" / "1080p").exists()
    for r in renditions:
        meta = ffprobe_json(tmp_path / "hls" / r.name / "seg_00000.ts")
        assert any(s["codec_type"] == "audio" and s["channels"] == 2 for s in meta["streams"])


def test_sub_480_source_gets_one_rendition_named_by_height_and_no_audio(
    clip_360p_silent: Path, tmp_path: Path
):
    info = probe(clip_360p_silent)
    renditions = transcode_hls(clip_360p_silent, info, tmp_path / "hls")
    assert [(r.name, r.width, r.height) for r in renditions] == [("360p", 640, 360)]
    master = (tmp_path / "hls" / "master.m3u8").read_text()
    assert 'CODECS="avc1.' in master and "mp4a" not in master
    meta = ffprobe_json(tmp_path / "hls" / "360p" / "seg_00000.ts")
    assert [s["codec_type"] for s in meta["streams"]] == ["video"]


def test_rotated_source_is_encoded_upright(tmp_path: Path):
    landscape = make_clip(tmp_path / "landscape.mp4", width=640, height=360, seconds=3, audio=None)
    portrait = tmp_path / "portrait.mp4"
    ffmpeg("-display_rotation", "90", "-i", str(landscape), "-c", "copy", str(portrait))
    renditions = transcode_hls(portrait, probe(portrait), tmp_path / "hls")
    # 272, not 270: the width is rounded to a multiple of 16 so the stream has no crop.
    assert [(r.name, r.width, r.height) for r in renditions] == [("480p", 272, 480)]


# ---- poster -------------------------------------------------------------------------

def test_poster_is_1280_wide_jpeg_at_ten_percent(sample_video: Path, tmp_path: Path):
    dest = tmp_path / "poster.jpg"
    extract_poster(sample_video, probe(sample_video), dest)
    with Image.open(dest) as img:
        assert img.format == "JPEG"
        assert img.size == (1280, 720)


def test_poster_is_not_upscaled(clip_360p_silent: Path, tmp_path: Path):
    dest = tmp_path / "poster.jpg"
    extract_poster(clip_360p_silent, probe(clip_360p_silent), dest)
    with Image.open(dest) as img:
        assert img.size == (640, 360)


# ---- audio chunks -------------------------------------------------------------------

def test_audio_chunks_are_16k_mono_mp3_with_contiguous_ranges(clip_720p: Path, tmp_path: Path):
    info = probe(clip_720p)  # 6 s of audio
    chunks = extract_audio_chunks(clip_720p, info, tmp_path, chunk_seconds=2)
    assert [c.index for c in chunks] == [0, 1, 2]
    assert [(c.start_ms, c.end_ms) for c in chunks] == [(0, 2000), (2000, 4000), (4000, info.audio_duration_ms)]
    for c in chunks:
        assert c.path == tmp_path / f"{c.index}.mp3"
        stream = ffprobe_json(c.path)["streams"][0]
        assert (stream["codec_name"], int(stream["sample_rate"]), stream["channels"]) == ("mp3", 16000, 1)
        assert int(stream["bit_rate"]) == pytest.approx(48_000, rel=0.05)


def test_default_chunk_length_is_ten_minutes(clip_720p: Path, tmp_path: Path):
    chunks = extract_audio_chunks(clip_720p, probe(clip_720p), tmp_path)
    assert len(chunks) == 1 and chunks[0].start_ms == 0


def test_no_audio_means_no_chunks(clip_360p_silent: Path, tmp_path: Path):
    assert extract_audio_chunks(clip_360p_silent, probe(clip_360p_silent), tmp_path) == []
