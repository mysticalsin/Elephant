"""Per-phase checkpoints in storage, so a restarted job skips finished phases.

A phase result is written first (`analysis/.result-{phase}.json`), then the empty marker
(`analysis/.done-{phase}`). Only the marker means "done"; a result without a marker is ignored.
"""

from __future__ import annotations

import json
from typing import Any

from .storage import ObjectNotFound, StorageClient

CONTENT_JSON = "application/json"


class Checkpoints:
    def __init__(self, storage: StorageClient, prefix: str) -> None:
        self._storage = storage
        self._prefix = prefix

    def marker_key(self, phase: str) -> str:
        return f"{self._prefix}analysis/.done-{phase}"

    def result_key(self, phase: str) -> str:
        return f"{self._prefix}analysis/.result-{phase}.json"

    def load(self, phase: str) -> dict[str, Any] | None:
        """The stored result if the phase is marked done, else None."""
        if not self._storage.exists(self.marker_key(phase)):
            return None
        try:
            return json.loads(self._storage.get_bytes(self.result_key(phase)))
        except ObjectNotFound:  # marker without a result: treat the phase as not done
            return None

    def save(self, phase: str, result: dict[str, Any]) -> None:
        self._storage.put_bytes(self.result_key(phase), json.dumps(result).encode(), CONTENT_JSON)
        self._storage.put_bytes(self.marker_key(phase), b"")
