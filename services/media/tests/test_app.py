import threading
import time

import pytest
from fastapi.testclient import TestClient

from conftest import FakeStorage
from helpers import MEDIA_SECRET, STORAGE_TOKEN, make_clip
from vision_media.app import create_app
from vision_media.job import JobManager, JobSpec, JobStatus

BODY = {
    "jobId": "job1",
    "versionId": "ver1",
    "sourceKey": "videos/v/versions/ver1/source",
    "outputPrefix": "videos/v/versions/ver1/",
    "storageBaseUrl": "http://127.0.0.1:9",
    "token": STORAGE_TOKEN,
}
AUTH = {"X-Media-Secret": MEDIA_SECRET}


class Gate:
    """A runner that blocks until released, to hold a job in the running state."""

    def __init__(self):
        self.release = threading.Event()
        self.started = threading.Event()
        self.specs: list[JobSpec] = []

    def __call__(self, spec: JobSpec, status: JobStatus) -> None:
        self.specs.append(spec)
        status.set_phase("transcode")
        self.started.set()
        self.release.wait(timeout=10)
        status.finish()


@pytest.fixture
def gate():
    g = Gate()
    yield g
    g.release.set()


@pytest.fixture
def client(gate):
    return TestClient(create_app(secret=MEDIA_SECRET, manager=JobManager(runner=gate)))


def test_healthz_needs_no_auth(client):
    assert client.get("/healthz").json() == {"ok": True}


def test_openapi_and_docs_are_not_exposed(client):
    for path in ("/docs", "/redoc", "/openapi.json"):
        assert client.get(path).status_code == 404


@pytest.mark.parametrize("headers", [{}, {"X-Media-Secret": "wrong"}, {"X-Media-Secret": MEDIA_SECRET + "x"},
                                      {"Authorization": f"Bearer {MEDIA_SECRET}"}])
def test_jobs_require_the_media_secret(client, headers, gate):
    assert client.post("/jobs", json=BODY, headers=headers).status_code == 401
    assert client.get("/jobs/job1", headers=headers).status_code == 401
    assert gate.specs == []


def test_create_app_refuses_to_start_without_a_secret(monkeypatch):
    monkeypatch.delenv("MEDIA_SECRET", raising=False)
    with pytest.raises(RuntimeError, match="MEDIA_SECRET"):
        create_app()
    with pytest.raises(RuntimeError, match="MEDIA_SECRET"):
        create_app(secret="short")


def test_post_returns_202_and_status_reports_the_phase(client, gate):
    r = client.post("/jobs", json=BODY, headers=AUTH)
    assert r.status_code == 202
    assert gate.started.wait(5)
    assert client.get("/jobs/job1", headers=AUTH).json() == {"state": "running", "phase": "transcode"}
    gate.release.set()
    for _ in range(100):
        body = client.get("/jobs/job1", headers=AUTH).json()
        if body["state"] != "running":
            break
        time.sleep(0.05)
    assert body == {"state": "done", "phase": "done"}


def test_same_job_id_is_idempotent_and_a_different_job_conflicts(client, gate):
    assert client.post("/jobs", json=BODY, headers=AUTH).status_code == 202
    assert gate.started.wait(5)
    assert client.post("/jobs", json=BODY, headers=AUTH).status_code == 202
    assert len(gate.specs) == 1
    other = client.post("/jobs", json={**BODY, "jobId": "job2"}, headers=AUTH)
    assert other.status_code == 409
    assert client.get("/jobs/job2", headers=AUTH).json() == {"state": "unknown"}


def test_unknown_job(client):
    assert client.get("/jobs/nope", headers=AUTH).json() == {"state": "unknown"}


def test_failed_job_can_be_retried_with_the_same_id():
    attempts: list[int] = []

    def flaky(spec: JobSpec, status: JobStatus) -> None:
        attempts.append(1)
        if len(attempts) == 1:
            status.fail("transcode", "transcode failed")
        else:
            status.finish()

    c = TestClient(create_app(secret=MEDIA_SECRET, manager=JobManager(runner=flaky)))

    def wait_state() -> dict:
        for _ in range(100):
            body = c.get("/jobs/job1", headers=AUTH).json()
            if body["state"] != "running":
                return body
            time.sleep(0.02)
        raise AssertionError("still running")

    assert c.post("/jobs", json=BODY, headers=AUTH).status_code == 202
    assert wait_state() == {"state": "failed", "phase": "transcode", "error": "transcode failed"}
    assert c.post("/jobs", json=BODY, headers=AUTH).status_code == 202
    assert wait_state() == {"state": "done", "phase": "done"}
    assert len(attempts) == 2


@pytest.mark.parametrize(
    "patch",
    [
        {"jobId": "../x"},
        {"jobId": ""},
        {"sourceKey": "../etc/passwd"},
        {"sourceKey": "/abs/key"},
        {"outputPrefix": "videos/v/versions/ver1"},  # must end with "/"
        {"outputPrefix": "videos/../x/"},
        {"storageBaseUrl": "file:///etc"},
        {"storageBaseUrl": "not a url"},
        {"token": ""},
    ],
)
def test_invalid_bodies_are_rejected(client, gate, patch):
    assert client.post("/jobs", json={**BODY, **patch}, headers=AUTH).status_code == 422
    assert gate.specs == []


def test_status_never_contains_the_storage_token(client, gate):
    client.post("/jobs", json=BODY, headers=AUTH)
    gate.started.wait(5)
    assert STORAGE_TOKEN not in client.get("/jobs/job1", headers=AUTH).text
    assert STORAGE_TOKEN not in repr(gate.specs[0])


def test_end_to_end_over_http_with_the_real_job_runner(fake_storage: FakeStorage, tmp_path, monkeypatch):
    monkeypatch.setenv("MEDIA_WORK_DIR", str(tmp_path / "work"))
    clip = make_clip(tmp_path / "c.mp4", width=640, height=360, seconds=4)
    fake_storage.objects[BODY["sourceKey"]] = clip.read_bytes()
    c = TestClient(create_app(secret=MEDIA_SECRET))
    body = {**BODY, "storageBaseUrl": fake_storage.url}

    assert c.post("/jobs", json=body, headers=AUTH).status_code == 202
    for _ in range(600):
        status = c.get("/jobs/job1", headers=AUTH).json()
        if status["state"] != "running":
            break
        time.sleep(0.1)

    assert status == {"state": "done", "phase": "done"}
    assert BODY["outputPrefix"] + "analysis/media.json" in fake_storage.objects
    assert list((tmp_path / "work").iterdir()) == []
