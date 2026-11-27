"""The live-ladder High profile check is skipped before the test starts."""

from pathlib import Path

MEDIA = Path(__file__).resolve().parents[1]
TRANSCODE = MEDIA / "tests" / "test_transcode.py"
RECORD = MEDIA / "vision_media" / "decision-record.md"
NAME = "test_live_ladder_encode_is_h264_high"


def _live_ladder(source: str) -> tuple[str, str]:
    lines = source.splitlines()
    start = next(i for i, line in enumerate(lines) if line.startswith(f"def {NAME}"))
    deco = start
    while deco > 0 and lines[deco - 1].strip() != "":
        deco -= 1
    if not lines[deco].startswith("@"):
        deco = start
    end = next((i for i in range(start + 1, len(lines)) if lines[i].startswith("def ")), len(lines))
    return "\n".join(lines[deco:start]), "\n".join(lines[start:end])


def test_live_ladder_skip_is_pytest_mark_skipif():
    decorators, body = _live_ladder(TRANSCODE.read_text())
    assert "pytest.mark.skipif" in decorators
    assert "pytest.skip(" not in body
    assert "pytest.mark.skipif" in RECORD.read_text()
