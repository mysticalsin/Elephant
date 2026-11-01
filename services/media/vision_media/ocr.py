"""OCR of keyframes with RapidOCR on ONNX Runtime, fully offline.

`rapidocr` v3 is the maintained package line (`rapidocr_onnxruntime` is the legacy 1.x name). Its wheel ships the
PP-OCRv6 multilingual detector/recogniser (Latin scripts incl. English and French) and the angle classifier, so the
container never downloads models at runtime; we still point the engine at explicit files and fail fast if one is
missing.
"""

from __future__ import annotations

import os
import threading
from pathlib import Path
from typing import Any

MIN_CONFIDENCE = 0.5
MODEL_FILES = {
    "Det": "PP-OCRv6_det_small.onnx",
    "Rec": "PP-OCRv6_rec_small.onnx",
    "Cls": "ch_ppocr_mobile_v2.0_cls_mobile.onnx",
}

_engine: Any = None
_engine_lock = threading.Lock()


def model_dir() -> Path:
    override = os.environ.get("MEDIA_OCR_MODEL_DIR")
    if override:
        return Path(override)
    import rapidocr

    return Path(rapidocr.__file__).parent / "models"


def model_paths() -> dict[str, Path]:
    root = model_dir()
    paths = {stage: root / name for stage, name in MODEL_FILES.items()}
    missing = [p.name for p in paths.values() if not p.is_file()]
    if missing:
        raise FileNotFoundError(f"OCR model files missing in {root}: {', '.join(missing)}")
    return paths


def get_engine() -> Any:
    global _engine
    with _engine_lock:
        if _engine is None:
            from rapidocr import RapidOCR

            params: dict[str, Any] = {f"{stage}.model_path": str(p) for stage, p in model_paths().items()}
            params["Global.log_level"] = "error"  # "no text found" is routine for video frames
            params["Global.text_score"] = MIN_CONFIDENCE
            _engine = RapidOCR(params=params)
        return _engine


def ocr_image(path: Path) -> list[dict[str, Any]]:
    """[{text, conf}] in reading order, keeping lines with confidence >= 0.5."""
    result = get_engine()(str(path))
    texts = result.txts or ()
    scores = result.scores or ()
    return [
        {"text": text.strip(), "conf": round(float(score), 4)}
        for text, score in zip(texts, scores, strict=True)
        if text.strip() and float(score) >= MIN_CONFIDENCE
    ]


if __name__ == "__main__":  # image build smoke test: python -m vision_media.ocr
    import tempfile

    from PIL import Image, ImageDraw, ImageFont

    model_paths()
    with tempfile.TemporaryDirectory() as tmp:
        probe_image = Path(tmp) / "probe.png"
        img = Image.new("RGB", (480, 120), "white")
        ImageDraw.Draw(img).text((20, 30), "Vision 2026", fill="black", font=ImageFont.load_default(48))
        img.save(probe_image)
        found = " ".join(line["text"] for line in ocr_image(probe_image))  # runs det, cls and rec
    if "Vision" not in found:
        raise SystemExit(f"OCR smoke test failed, read: {found!r}")
    print("OCR models OK, read:", found)
