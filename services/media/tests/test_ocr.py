from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

from helpers import ffmpeg
from vision_media.ocr import MIN_CONFIDENCE, model_paths, ocr_image

# A TrueType font with accented Latin glyphs: macOS on developer machines, DejaVu on Linux (CI and the container).
LATIN_FONTS = (
    "/System/Library/Fonts/Supplemental/Arial.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
)


def latin_font(size: int) -> ImageFont.FreeTypeFont:
    for candidate in LATIN_FONTS:
        if Path(candidate).is_file():
            return ImageFont.truetype(candidate, size)
    raise FileNotFoundError(f"no Latin TrueType font found; install one of {LATIN_FONTS}")


def test_bundled_models_are_available_locally():
    for path in model_paths().values():
        assert path.is_file() and path.stat().st_size > 100_000


def test_finds_acme_in_a_frame_between_zero_and_ten_seconds(sample_video: Path, tmp_path: Path):
    frame = tmp_path / "frame.jpg"
    ffmpeg("-ss", "2", "-i", str(sample_video), "-frames:v", "1", "-vf", "scale=1280:-2", str(frame))
    results = ocr_image(frame)
    text = " ".join(r["text"] for r in results)
    assert "ACME" in text and "Logistics" in text
    assert all(set(r) == {"text", "conf"} and MIN_CONFIDENCE <= r["conf"] <= 1 for r in results)


def test_finds_second_banner_between_twenty_and_thirty_seconds(sample_video: Path, tmp_path: Path):
    frame = tmp_path / "frame.jpg"
    ffmpeg("-ss", "25", "-i", str(sample_video), "-frames:v", "1", "-vf", "scale=1280:-2", str(frame))
    assert "Quarterly results" in " ".join(r["text"] for r in ocr_image(frame))


def test_recognises_french_latin_text(tmp_path: Path):
    img = Image.new("RGB", (900, 200), "white")
    font = latin_font(44)
    ImageDraw.Draw(img).text((20, 50), "Résumé trimestriel : coût déjà élevé", fill="black", font=font)
    path = tmp_path / "fr.png"
    img.save(path)
    text = " ".join(r["text"] for r in ocr_image(path))
    assert "trimestriel" in text and "coût" in text


def test_blank_frame_has_no_text(tmp_path: Path):
    path = tmp_path / "blank.png"
    Image.new("RGB", (640, 360), "gray").save(path)
    assert ocr_image(path) == []
