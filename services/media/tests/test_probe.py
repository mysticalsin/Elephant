from pathlib import Path

import pytest

from helpers import ffmpeg, make_clip
from vision_media.probe import NotAVideo, probe


def test_rejects_text_file_renamed_mp4(tmp_path: Path):
    fake = tmp_path / "video.mp4"
    fake.write_text("this is not a video, just some text\n" * 50)
    with pytest.raises(NotAVideo, match="^not a video$"):
        probe(fake)


def test_rejects_audio_only_file(tmp_path: Path):
    audio = tmp_path / "song.mp3"
    ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=2", str(audio))
    with pytest.raises(NotAVideo):
        probe(audio)


def test_rejects_audio_with_cover_art(tmp_path: Path):
    cover = tmp_path / "cover.png"
    ffmpeg("-f", "lavfi", "-i", "color=c=red:s=320x240:d=1", "-frames:v", "1", str(cover))
    mp3 = tmp_path / "song_with_cover.mp3"
    ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-i", str(cover),
           "-map", "0:a", "-map", "1:v", "-c:v", "copy", "-disposition:v", "attached_pic", str(mp3))
    with pytest.raises(NotAVideo):
        probe(mp3)


def test_probes_fixture(sample_video: Path):
    info = probe(sample_video)
    assert (info.width, info.height) == (1920, 1080)
    assert info.has_audio is True
    assert info.duration_ms == pytest.approx(40_000, abs=100)
    assert info.audio_channels == 1
    assert info.audio_duration_ms == pytest.approx(40_000, abs=300)


def test_probes_video_without_audio(clip_360p_silent: Path):
    info = probe(clip_360p_silent)
    assert (info.width, info.height) == (640, 360)
    assert info.has_audio is False
    assert info.audio_duration_ms == 0


def test_rotation_metadata_swaps_displayed_dimensions(tmp_path: Path):
    src = make_clip(tmp_path / "landscape.mp4", width=640, height=360, seconds=2, audio=None)
    rotated = tmp_path / "rotated.mp4"
    ffmpeg("-display_rotation", "90", "-i", str(src), "-c", "copy", str(rotated))
    info = probe(rotated)
    assert (info.width, info.height) == (360, 640)
