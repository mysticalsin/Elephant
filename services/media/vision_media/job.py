"""Job orchestration: run the phases in order with storage checkpoints, and track in-memory job state."""

from __future__ import annotations

import json
import logging
import os
import shutil
import tempfile
import threading
from collections import OrderedDict
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Literal

from .checkpoints import Checkpoints
from .keyframes import Keyframe, extract_keyframes
from .ocr import ocr_image
from .probe import ProbeResult, probe
from .storage import StorageClient
from .tools import SafeError
from .transcode import extract_audio_chunks, extract_poster, transcode_hls

log = logging.getLogger("vision_media")

PHASES = ("probe", "transcode", "audio", "keyframes", "ocr")
MAX_HISTORY = 50

_CONTENT_TYPES = {
    ".m3u8": "application/vnd.apple.mpegurl",
    ".ts": "video/mp2t",
    ".jpg": "image/jpeg",
    ".mp3": "audio/mpeg",
    ".json": "application/json",
}


@dataclass(frozen=True)
class JobSpec:
    job_id: str
    version_id: str
    source_key: str
    output_prefix: str
    storage_base_url: str
    token: str = field(repr=False)  # storage bearer token: never logged, never reported


class JobStatus:
    """Thread-safe job state: written by the worker thread, read by the API."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self.state: Literal["running", "done", "failed"] = "running"
        self.phase = PHASES[0]
        self.error: str | None = None
        self.phases_run: list[str] = []  # phases that actually executed (not skipped via checkpoint)

    def set_phase(self, phase: str) -> None:
        with self._lock:
            self.phase = phase

    def ran(self, phase: str) -> None:
        with self._lock:
            self.phases_run.append(phase)

    def finish(self) -> None:
        with self._lock:
            self.state, self.phase = "done", "done"

    def fail(self, phase: str, error: str) -> None:
        with self._lock:
            self.state, self.phase, self.error = "failed", phase, error

    def snapshot(self) -> dict[str, str]:
        with self._lock:
            out = {"state": self.state, "phase": self.phase}
            if self.error is not None:
                out["error"] = self.error
            return out


def _content_type(path: str) -> str:
    return _CONTENT_TYPES.get(Path(path).suffix, "application/octet-stream")


class _JobRun:
    def __init__(self, spec: JobSpec, status: JobStatus, storage: StorageClient, workdir: Path) -> None:
        self.spec = spec
        self.status = status
        self.storage = storage
        self.checkpoints = Checkpoints(storage, spec.output_prefix)
        self.out = workdir / "out"
        self.out.mkdir()
        self._source = workdir / "source"
        self._source_ready = False
        self.info: ProbeResult | None = None

    def key(self, relative: str) -> str:
        return self.spec.output_prefix + relative

    def source(self) -> Path:
        """Download the source on first need, so a fully checkpointed rerun never fetches it."""
        if not self._source_ready:
            self.storage.download(self.spec.source_key, self._source)
            self._source_ready = True
        return self._source

    def upload(self, relative: str, path: Path) -> None:
        self.storage.put_file(self.key(relative), path, _content_type(relative))

    def phase(self, name: str, work: Callable[[], dict[str, Any]]) -> dict[str, Any]:
        self.status.set_phase(name)
        done = self.checkpoints.load(name)
        if done is not None:
            return done
        result = work()
        self.checkpoints.save(name, result)
        self.status.ran(name)
        return result

    # -- phases ------------------------------------------------------------------------

    def probe(self) -> dict[str, Any]:
        return probe(self.source()).to_dict()

    def transcode(self) -> dict[str, Any]:
        assert self.info is not None
        src = self.source()
        hls = self.out / "hls"
        renditions = transcode_hls(src, self.info, hls)
        poster = self.out / "poster.jpg"
        extract_poster(src, self.info, poster)

        files = sorted(
            (p for p in hls.rglob("*") if p.is_file()),
            key=lambda p: (p.name == "master.m3u8", p.suffix == ".m3u8", str(p)),  # segments, playlists, master
        )
        for path in files:
            self.upload(f"hls/{path.relative_to(hls).as_posix()}", path)
        self.upload("poster.jpg", poster)
        return {
            "renditions": [
                {
                    "name": r.name,
                    "width": r.width,
                    "height": r.height,
                    "bandwidth": r.bandwidth,
                    "playlistKey": f"hls/{r.name}/index.m3u8",
                }
                for r in renditions
            ],
            "posterKey": "poster.jpg",
        }

    def audio(self) -> dict[str, Any]:
        assert self.info is not None
        chunks = extract_audio_chunks(self.source(), self.info, self.out / "audio") if self.info.has_audio else []
        for chunk in chunks:
            self.upload(f"analysis/audio/{chunk.index}.mp3", chunk.path)
        return {
            "chunks": [
                {"key": f"analysis/audio/{c.index}.mp3", "startMs": c.start_ms, "endMs": c.end_ms} for c in chunks
            ]
        }

    def keyframes(self) -> dict[str, Any]:
        assert self.info is not None
        frames: list[Keyframe] = extract_keyframes(self.source(), self.info, self.out / "frames")
        for frame in frames:
            self.upload(f"frames/{frame.path.name}", frame.path)
        return {"frames": [{"key": f"frames/{f.path.name}", "ms": f.ms} for f in frames]}

    def ocr(self, keyframes: dict[str, Any]) -> dict[str, Any]:
        frames_dir = self.out / "frames"
        frames_dir.mkdir(exist_ok=True)
        out = []
        for frame in keyframes["frames"]:
            local = frames_dir / Path(frame["key"]).name
            if not local.exists():  # keyframes phase was checkpointed in an earlier run
                self.storage.download(self.key(frame["key"]), local)
            out.append({**frame, "ocr": ocr_image(local)})
        return {"frames": out}

    # -- result ------------------------------------------------------------------------

    def media_json(self, transcode: dict[str, Any], audio: dict[str, Any], ocr: dict[str, Any]) -> bytes:
        assert self.info is not None
        full = self.key
        media = {
            "durationMs": self.info.duration_ms,
            "width": self.info.width,
            "height": self.info.height,
            "hasAudio": self.info.has_audio,
            "renditions": [{**r, "playlistKey": full(r["playlistKey"])} for r in transcode["renditions"]],
            "posterKey": full(transcode["posterKey"]),
            "audioChunks": [{**c, "key": full(c["key"])} for c in audio["chunks"]],
            "frames": [{**f, "key": full(f["key"])} for f in ocr["frames"]],
        }
        return json.dumps(media, separators=(",", ":")).encode()


def _remove_remaining(path: Path) -> list[BaseException]:
    """Delete whatever rmtree left after it raised. Does not call rmtree."""
    errors: list[BaseException] = []
    if not path.exists():
        return errors
    for current, dirnames, filenames in os.walk(path, topdown=False):
        directory = Path(current)
        for name in filenames:
            try:
                (directory / name).unlink()
            except OSError as exc:
                errors.append(exc)
        for name in dirnames:
            try:
                (directory / name).rmdir()
            except OSError as exc:
                errors.append(exc)
    try:
        path.rmdir()
    except OSError as exc:
        errors.append(exc)
    return errors


def run_job(
    spec: JobSpec,
    status: JobStatus,
    *,
    work_root: Path | None = None,
    storage: StorageClient | None = None,
) -> None:
    """Run every phase (skipping checkpointed ones) and record the outcome in `status`.

    Exception is recorded and swallowed. BaseException is recorded and re-raised.
    """
    phase = PHASES[0]
    root = work_root or (Path(os.environ["MEDIA_WORK_DIR"]) if os.environ.get("MEDIA_WORK_DIR") else None)
    if root is not None:
        root.mkdir(parents=True, exist_ok=True)
    workdir = Path(tempfile.mkdtemp(prefix="job-", dir=root))
    owned_storage = storage is None
    client = storage
    completed = False
    try:
        if client is None:
            client = StorageClient(spec.storage_base_url, spec.token)
        run = _JobRun(spec, status, client, workdir)
        phase = "probe"
        run.info = ProbeResult.from_dict(run.phase(phase, run.probe))
        phase = "transcode"
        transcode = run.phase(phase, run.transcode)
        phase = "audio"
        audio = run.phase(phase, run.audio)
        phase = "keyframes"
        keyframes = run.phase(phase, run.keyframes)
        phase = "ocr"
        ocr = run.phase(phase, lambda: run.ocr(keyframes))
        # media.json goes last: its presence means every phase finished.
        client.put_bytes(run.key("analysis/media.json"), run.media_json(transcode, audio, ocr), "application/json")
        completed = True
    except SafeError as exc:
        log.warning("job %s failed in %s: %s", spec.job_id, phase, exc)
        status.fail(phase, str(exc))
    except Exception:
        log.exception("job %s crashed in %s", spec.job_id, phase)
        status.fail(phase, f"{phase} failed")
    except BaseException:
        log.exception("job %s aborted in %s", spec.job_id, phase)
        status.fail(phase, f"{phase} failed")
        raise
    finally:
        # close() is its own try so a failure there still reaches rmtree. The nested
        # finally runs rmtree even when close() raises BaseException.
        try:
            if owned_storage and client is not None:
                try:
                    client.close()
                except Exception:
                    log.exception("job %s storage close failed", spec.job_id)
                    if status.snapshot()["state"] == "running":
                        status.fail("cleanup", "cleanup failed")
                except BaseException:
                    log.exception("job %s storage close aborted", spec.job_id)
                    if status.snapshot()["state"] == "running":
                        status.fail("cleanup", "cleanup failed")
                    raise
        finally:
            # The worker is a daemon thread and is never joined, so a client can observe
            # status the moment it changes. onexc keeps walking after one entry fails.
            cleanup_errors: list[BaseException] = []

            def _record_cleanup_error(_func, _path, exc: BaseException) -> None:
                cleanup_errors.append(exc)

            try:
                shutil.rmtree(workdir, onexc=_record_cleanup_error)
            except Exception:
                cleanup_errors.append(Exception("cleanup failed"))
                # rmtree stopped before the directory was gone. A second walk uses
                # unlink and rmdir, so a raised rmtree does not leave job-* behind.
                cleanup_errors.extend(_remove_remaining(workdir))
            if cleanup_errors and status.snapshot()["state"] == "running":
                log.error("job %s cleanup failed", spec.job_id)
                status.fail("cleanup", "cleanup failed")
            elif completed and status.snapshot()["state"] == "running":
                status.finish()


class JobManager:
    """In-memory job registry that runs one job at a time on a background thread."""

    def __init__(self, runner: Callable[[JobSpec, JobStatus], None] = run_job) -> None:
        self._runner = runner
        self._lock = threading.Lock()
        self._jobs: OrderedDict[str, JobStatus] = OrderedDict()

    def submit(self, spec: JobSpec) -> Literal["accepted", "conflict"]:
        """Start the job. Re-submitting a running/finished job id is a no-op; a failed id is retried."""
        with self._lock:
            existing = self._jobs.get(spec.job_id)
            if existing is not None and existing.state != "failed":
                return "accepted"
            if any(s.state == "running" for s in self._jobs.values()):
                return "conflict"
            status = JobStatus()
            self._jobs[spec.job_id] = status
            self._jobs.move_to_end(spec.job_id)
            while len(self._jobs) > MAX_HISTORY:
                self._jobs.popitem(last=False)
            threading.Thread(target=self._runner, args=(spec, status), name=f"job-{spec.job_id}", daemon=True).start()
            return "accepted"

    def get(self, job_id: str) -> dict[str, str]:
        with self._lock:
            status = self._jobs.get(job_id)
        return status.snapshot() if status else {"state": "unknown"}
