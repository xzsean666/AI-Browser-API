from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app


def test_health_and_internal_token_guard(monkeypatch) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "test-internal-secret")
    get_settings.cache_clear()

    client = TestClient(app)

    health_resp = client.get("/health")
    assert health_resp.status_code == 200
    body = health_resp.json()
    assert body["engineId"] == "browser-use"
    assert body["modes"] == ["natural"]
    assert body["status"] == "ok"

    unauth_resp = client.post("/v1/tasks/tsk_1/cancel")
    assert unauth_resp.status_code == 401

    wrong_resp = client.post(
        "/v1/tasks/tsk_1/cancel",
        headers={"X-Internal-Token": "wrong"},
    )
    assert wrong_resp.status_code == 401

    ok_resp = client.post(
        "/v1/tasks/tsk_1/cancel",
        headers={"X-Internal-Token": "test-internal-secret"},
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json() == {"taskId": "tsk_1", "cancelled": True}

    get_settings.cache_clear()
