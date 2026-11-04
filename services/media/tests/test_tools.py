import subprocess

from vision_media.tools import ffmpeg_cmd, ffprobe_cmd


def test_ffmpeg_and_ffprobe_restrict_protocols_before_any_input():
    for cmd in (ffmpeg_cmd("-i", "in.mp4", "out.mp4"), ffprobe_cmd("in.mp4")):
        i = cmd.index("-protocol_whitelist")
        assert cmd[i + 1] == "file,pipe"
        assert i < cmd.index("in.mp4")


def test_network_playlist_is_refused(tmp_path):
    playlist = tmp_path / "evil.m3u8"
    playlist.write_text("#EXTM3U\n#EXTINF:1,\nhttp://127.0.0.1:9/seg.ts\n#EXT-X-ENDLIST\n")
    proc = subprocess.run(
        ffprobe_cmd("-show_streams", str(playlist)), capture_output=True, text=True, check=False, timeout=30
    )
    assert proc.returncode != 0
