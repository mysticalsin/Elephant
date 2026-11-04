"""HTTP API (port 8080): POST /jobs, GET /jobs/{id}, GET /healthz."""

from __future__ import annotations

import hmac
import logging
import os
import re
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException, Path
from pydantic import AnyHttpUrl, BaseModel, Field, field_validator

from .job import JobManager, JobSpec

MIN_SECRET_LENGTH = 16
_ID = r"^[A-Za-z0-9_-]{1,64}$"
_KEY = re.compile(r"^[A-Za-z0-9._~=@+-]+(/[A-Za-z0-9._~=@+-]+)*/?$")


def _safe_key(value: str) -> str:
    if len(value) > 1024 or not _KEY.match(value) or any(part in ("..", ".") for part in value.split("/")):
        raise ValueError("invalid storage key")
    return value


class JobRequest(BaseModel):
    jobId: str = Field(pattern=_ID)
    versionId: str = Field(pattern=_ID)
    sourceKey: str
    outputPrefix: str
    storageBaseUrl: AnyHttpUrl
    token: str = Field(min_length=1, max_length=4096)

    @field_validator("sourceKey")
    @classmethod
    def _source(cls, v: str) -> str:
        if v.endswith("/"):
            raise ValueError("sourceKey must be an object key")
        return _safe_key(v)

    @field_validator("outputPrefix")
    @classmethod
    def _prefix(cls, v: str) -> str:
        if not v.endswith("/"):
            raise ValueError("outputPrefix must end with '/'")
        return _safe_key(v)

    def to_spec(self) -> JobSpec:
        return JobSpec(
            job_id=self.jobId,
            version_id=self.versionId,
            source_key=self.sourceKey,
            output_prefix=self.outputPrefix,
            storage_base_url=str(self.storageBaseUrl),
            token=self.token,
        )


def create_app(secret: str | None = None, manager: JobManager | None = None) -> FastAPI:
    """Build the app. Fails closed: without a MEDIA_SECRET of at least 16 characters it refuses to start."""
    secret = os.environ.get("MEDIA_SECRET", "") if secret is None else secret
    if len(secret) < MIN_SECRET_LENGTH:
        raise RuntimeError(f"MEDIA_SECRET must be set to at least {MIN_SECRET_LENGTH} characters")
    expected = secret.encode()
    manager = manager or JobManager()

    if not logging.getLogger().handlers:
        logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"))
    logging.getLogger("httpx").setLevel(logging.WARNING)  # request lines would carry storage URLs
    logging.getLogger("pyscenedetect").setLevel(logging.WARNING)

    def require_secret(x_media_secret: Annotated[str | None, Header()] = None) -> None:
        if x_media_secret is None or not hmac.compare_digest(x_media_secret.encode(), expected):
            raise HTTPException(status_code=401, detail="unauthorized")

    app = FastAPI(title="vision-media", docs_url=None, redoc_url=None, openapi_url=None)

    @app.get("/healthz")
    def healthz() -> dict[str, bool]:
        return {"ok": True}

    @app.post("/jobs", status_code=202, dependencies=[Depends(require_secret)])
    def create_job(body: JobRequest) -> dict[str, str]:
        if manager.submit(body.to_spec()) == "conflict":
            raise HTTPException(status_code=409, detail="another job is running")
        return {"jobId": body.jobId, "state": manager.get(body.jobId)["state"]}

    @app.get("/jobs/{job_id}", dependencies=[Depends(require_secret)])
    def get_job(job_id: Annotated[str, Path(pattern=_ID)]) -> dict[str, str]:
        return manager.get(job_id)

    return app
