"""Keyframe selection: scene cuts + one frame per 10 s, perceptual-hash dedupe, uniform cap."""

from __future__ import annotations

import logging
from dataclasses import dataclass
from pathlib import Path

import imagehash
from scenedetect import AdaptiveDetector, detect

from .probe import ProbeResult
from .tools import grab_frame, save_jpeg

log = logging.getLogger("vision_media")

MAX_FRAMES = 60
FALLBACK_INTERVAL_S = 10.0
PHASH_MAX_DISTANCE = 6
MAX_CANDIDATES = 600  # bound the extraction work on very long or very cut-heavy videos
_OFFSET_S = 0.5  # sample just after a cut / at the start, not on a possibly black first frame
_END_MARGIN_S = 0.2


@dataclass(frozen=True)
class Keyframe:
    index: int
    ms: int
    path: Path


def subsample_uniform[T](items: list[T], cap: int) -> list[T]:
    """At most `cap` items, evenly spread, always keeping the first and the last."""
    n = len(items)
    if n <= cap:
        return list(items)
    if cap == 1:
        return [items[0]]
    return [items[round(i * (n - 1) / (cap - 1))] for i in range(cap)]


def candidate_times(scene_starts: list[float], duration_s: float) -> list[float]:
    """Sample points in seconds: just after each scene start, plus every 10 s as the fallback."""
    bounds = sorted({0.0, *scene_starts})
    ends = [*bounds[1:], duration_s]
    times = {round(a + min(_OFFSET_S, (b - a) / 2), 3) for a, b in zip(bounds, ends, strict=True) if b > a}
    t = _OFFSET_S
    while t < duration_s - _END_MARGIN_S:
        times.add(round(t, 3))
        t += FALLBACK_INTERVAL_S
    return subsample_uniform(sorted(t for t in times if 0 <= t < duration_s), MAX_CANDIDATES)


def dedupe_hashes(hashes: list[imagehash.ImageHash], max_distance: int = PHASH_MAX_DISTANCE) -> list[int]:
    """Indices to keep: a frame is dropped when within `max_distance` bits of any kept frame."""
    kept: list[int] = []
    for i, h in enumerate(hashes):
        if all(h - hashes[k] > max_distance for k in kept):
            kept.append(i)
    return kept


def detect_scene_starts(src: Path) -> list[float]:
    try:
        scenes = detect(str(src), AdaptiveDetector(), show_progress=False)
    except Exception:
        # Degrade to the fixed 10 s sampling rather than fail a job that already transcoded fine.
        log.warning("scene detection failed; using interval sampling only", exc_info=True)
        return []
    return [start.seconds for start, _ in scenes]


def extract_keyframes(src: Path, info: ProbeResult, out_dir: Path) -> list[Keyframe]:
    """Write out_dir/{n:03d}.jpg (JPEG q85, <= 1280 wide, n from 0); returns frames in time order."""
    out_dir.mkdir(parents=True, exist_ok=True)
    times = candidate_times(detect_scene_starts(src), info.duration_ms / 1000)

    kept: list[tuple[float, imagehash.ImageHash, Path]] = []
    for i, t in enumerate(times):
        img = grab_frame(src, t)
        if img is None:
            continue
        h = imagehash.phash(img)
        if any(h - kh <= PHASH_MAX_DISTANCE for _, kh, _ in kept):
            continue
        path = out_dir / f"cand_{i:04d}.jpg"
        save_jpeg(img, path)
        kept.append((t, h, path))

    chosen = subsample_uniform(kept, MAX_FRAMES)
    chosen_paths = {p for _, _, p in chosen}
    for _, _, path in kept:
        if path not in chosen_paths:
            path.unlink()
    frames = []
    for n, (t, _, path) in enumerate(chosen):
        final = path.rename(out_dir / f"{n:03d}.jpg")
        frames.append(Keyframe(n, round(t * 1000), final))
    return frames
