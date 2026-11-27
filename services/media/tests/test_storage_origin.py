"""The container refuses a storage callback whose origin is not on the allow-list."""

from fastapi.testclient import TestClient

from test_app import AUTH, BODY
from vision_media.app import create_app
from vision_media.job import JobManager, JobSpec, JobStatus


def _client(monkeypatch, allow: str | None):
    if allow is None:
        monkeypatch.delenv("MEDIA_STORAGE_ORIGINS", raising=False)
    else:
        monkeypatch.setenv("MEDIA_STORAGE_ORIGINS", allow)
    specs: list[JobSpec] = []

    def runner(spec: JobSpec, status: JobStatus) -> None:
        specs.append(spec)
        status.finish()

    return TestClient(create_app(secret=AUTH["X-Media-Secret"], manager=JobManager(runner=runner))), specs


def test_a_foreign_origin_is_refused_when_the_allow_list_is_set(monkeypatch):
    client, specs = _client(monkeypatch, "http://127.0.0.1:9")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://evil.example/storage"},
        headers=AUTH,
    )
    assert response.status_code == 422
    assert specs == []


def test_the_listed_origin_is_accepted(monkeypatch):
    client, specs = _client(monkeypatch, "http://127.0.0.1:9")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "http://127.0.0.1:9/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1


def test_a_default_port_matches_the_listed_origin(monkeypatch):
    client, specs = _client(monkeypatch, "https://vision.example")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://vision.example:443/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1


def test_a_foreign_scheme_is_refused(monkeypatch):
    client, specs = _client(monkeypatch, "https://vision.example")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "http://vision.example/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 422
    assert specs == []


def test_an_allow_list_default_port_matches_the_normalized_url(monkeypatch):
    client, specs = _client(monkeypatch, "https://vision.example:443")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://vision.example/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1


def test_an_http_default_port_on_the_allow_list_matches_the_normalized_url(monkeypatch):
    client, specs = _client(monkeypatch, "http://vision.example:80")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "http://vision.example/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1


def test_a_non_default_port_is_refused(monkeypatch):
    client, specs = _client(monkeypatch, "https://vision.example")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://vision.example:8443/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 422
    assert specs == []


def test_a_browser_punycode_origin_matches_a_unicode_allow_list(monkeypatch):
    client, specs = _client(monkeypatch, "https://münchen.example")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://xn--mnchen-3ya.example/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1


def test_a_browser_punycode_origin_matches_a_unicode_allow_list_with_a_default_port(monkeypatch):
    client, specs = _client(monkeypatch, "https://münchen.example:443")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://xn--mnchen-3ya.example/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1


def test_an_old_idna_spelling_is_not_the_browser_origin(monkeypatch):
    client, specs = _client(monkeypatch, "https://straße.example")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://strasse.example/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 422
    assert specs == []


def test_a_sharp_s_allow_list_matches_the_browser_punycode(monkeypatch):
    client, specs = _client(monkeypatch, "https://straße.example")
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://xn--strae-oqa.example/internal/storage"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1


def test_without_an_allow_list_any_http_origin_is_still_accepted(monkeypatch):
    client, specs = _client(monkeypatch, None)
    response = client.post(
        "/jobs",
        json={**BODY, "storageBaseUrl": "https://evil.example"},
        headers=AUTH,
    )
    assert response.status_code == 202
    assert len(specs) == 1
