from dataclasses import dataclass, field
from types import SimpleNamespace
from typing import Any

from fastapi.testclient import TestClient

from app.agent_runner import AgentRunner, detect_human_signal
from app.config import get_settings
from app.main import app, get_agent_runner
from app.schemas import (
    EngineExecuteRequest,
    EngineExecutionStatus,
    EngineModelPayload,
    ErrorCode,
    ExecutionLimits,
    HumanReason,
    ModelProvider,
)


@dataclass
class _FakeHistory:
    status: str = "completed"
    text: str = "Extracted order summary"
    output: Any = "Extracted order summary"
    steps: int = 1
    duration_s: float = 0.2
    usage: dict[str, int] = field(default_factory=dict)
    cost_usd: float | None = 0.0
    partial: Any = None
    error: str | None = None
    messages: list[Any] = field(default_factory=list)
    success: bool | None = True
    structured_output: Any = None


class _FakeBrowser:
    def __init__(self, cdp_url: str, chrome_alive_ref: dict[str, bool]) -> None:
        self.cdp_url = cdp_url
        self.stopped_daemon = False
        self.killed_chrome = False
        self._chrome_alive_ref = chrome_alive_ref

    async def stop(self) -> list[Any]:
        # Stopping local IPC daemon leaves remote Chrome alive.
        self.stopped_daemon = True
        assert self._chrome_alive_ref["alive"] is True
        return []

    async def kill(self) -> list[Any]:
        self.killed_chrome = True
        return []

    def _screenshot(self, timeout: float = 5.0) -> bytes:
        return b"\xff\xd8\xff\xe0fake-jpeg"


def _sample_request(**overrides: Any) -> EngineExecuteRequest:
    base = {
        "taskId": "tsk_bu_1",
        "mode": "natural",
        "cdpWsUrl": "ws://chrome-1:9222/devtools/browser/abc",
        "instruction": "Read the title of the page",
        "model": EngineModelPayload(
            id="mod_1",
            provider=ModelProvider.OPENAI_COMPATIBLE,
            modelName="mock-model",
            baseUrl="http://mock-llm:9000/v1",
            apiKey="sk-never-leak-this-secret",
        ),
        "limits": ExecutionLimits(timeoutMs=30_000, maxSteps=5),
    }
    base.update(overrides)
    return EngineExecuteRequest(**base)


async def test_agent_runner_completes_and_keeps_remote_chrome_alive():
    chrome_alive = {"alive": True}
    browsers: list[_FakeBrowser] = []

    class _FakeAgent:
        def __init__(self, **kwargs: Any) -> None:
            self.kwargs = kwargs
            self.closed = False

        async def run(self, max_steps: int = 10, timeout: float = 30.0) -> _FakeHistory:
            assert max_steps == 5
            assert timeout == 30.0
            part = SimpleNamespace(
                tool_name="python",
                args={"code": "goto_url('https://example.com')"},
            )
            msg = SimpleNamespace(parts=[part])
            return _FakeHistory(
                status="completed",
                text='{"title":"Mock Shop"}',
                messages=[msg],
                success=True,
            )

        async def close(self) -> None:
            self.closed = True

    runner = AgentRunner(
        browser_factory=lambda cdp_url: (
            browsers.append(_FakeBrowser(cdp_url, chrome_alive)) or browsers[-1]
        ),
        agent_factory=lambda **kw: _FakeAgent(**kw),
        llm_factory=lambda m: object(),
    )

    resp = await runner.execute(_sample_request(), is_cancelled=lambda _: False)
    assert resp.executionStatus == EngineExecutionStatus.COMPLETED
    assert resp.data == {"title": "Mock Shop"}
    assert len(browsers) == 1
    assert browsers[0].stopped_daemon is True
    assert browsers[0].killed_chrome is False
    assert chrome_alive["alive"] is True
    assert any(a.type.value == "snapshot" for a in resp.artifacts)
    assert any(a.type.value == "log" for a in resp.artifacts)
    shot = next((a for a in resp.artifacts if a.type.value == "screenshot"), None)
    assert shot is not None
    assert shot.mimeType == "image/jpeg"
    assert shot.filename.endswith(".jpg")


async def test_agent_runner_applies_resume_context_and_prevents_approval_loop():
    captured_extend_msg: list[str] = []

    class _ResumeAgent:
        def __init__(self, **kwargs: Any) -> None:
            captured_extend_msg.append(str(kwargs.get("extend_system_message") or ""))

        async def run(self, **kwargs: Any) -> _FakeHistory:
            return _FakeHistory(
                status="completed",
                text="Completed submit order after operator approval",
                success=True,
            )

        async def close(self) -> None:
            return None

    runner = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, {"alive": True}),
        agent_factory=lambda **kw: _ResumeAgent(**kw),
        llm_factory=lambda m: object(),
    )

    resp = await runner.execute(
        _sample_request(
            sensitiveActions=["submit"],
            resumeContext={
                "humanNote": "2FA verified by operator",
                "approved": True,
                "finalUrl": "https://shop.example/confirm",
            },
        ),
        is_cancelled=lambda _: False,
    )
    assert resp.executionStatus == EngineExecutionStatus.COMPLETED
    assert captured_extend_msg
    assert "2FA verified by operator" in captured_extend_msg[0]
    assert "EXPLICITLY APPROVED" in captured_extend_msg[0]
    assert "[NEEDS_HUMAN:sensitive_action]" not in captured_extend_msg[0]


async def test_agent_runner_detects_needs_human_signals_and_redacts_secrets():
    chrome_alive = {"alive": True}

    class _CaptchaAgent:
        async def run(self, **kwargs: Any) -> _FakeHistory:
            return _FakeHistory(
                status="completed",
                text="[NEEDS_HUMAN:captcha_required] Encountered Cloudflare Turnstile challenge",
                success=False,
            )

        async def close(self) -> None:
            return None

    runner = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, chrome_alive),
        agent_factory=lambda **kw: _CaptchaAgent(),
        llm_factory=lambda m: object(),
    )

    resp = await runner.execute(_sample_request(), is_cancelled=lambda _: False)
    assert resp.executionStatus == EngineExecutionStatus.NEEDS_HUMAN
    assert resp.humanReason == HumanReason.CAPTCHA_REQUIRED
    assert "Turnstile" in (resp.summary or "")

    assert detect_human_signal(
        text="Attempting delete_account action",
        sensitive_actions=["delete_account"],
        execution_finished_cleanly=False,
    ) == (
        HumanReason.SENSITIVE_ACTION,
        "Sensitive action 'delete_account' requires explicit operator approval",
    )

    class _FailingAgent:
        async def run(self, **kwargs: Any) -> _FakeHistory:
            raise RuntimeError("Upstream 401 with key sk-never-leak-this-secret")

        async def close(self) -> None:
            return None

    failing_runner = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, chrome_alive),
        agent_factory=lambda **kw: _FailingAgent(),
        llm_factory=lambda m: object(),
    )
    err_resp = await failing_runner.execute(_sample_request(), is_cancelled=lambda _: False)
    assert err_resp.executionStatus == EngineExecutionStatus.FAILED
    assert "sk-never-leak-this-secret" not in (err_resp.errorMessage or "")
    assert "[REDACTED]" in (err_resp.errorMessage or "")


async def test_agent_runner_falls_back_to_use_vision_false_on_multimodal_error():
    seen_use_vision: list[Any] = []

    class _FallbackAgent:
        def __init__(self, **kwargs: Any) -> None:
            self.use_vision = kwargs.get("use_vision")
            seen_use_vision.append(self.use_vision)

        async def run(self, **kwargs: Any) -> _FakeHistory:
            if self.use_vision is not False:
                raise RuntimeError(
                    "Received multimodal data but multimodal processing is not enabled"
                )
            return _FakeHistory(status="completed", text="Text-only completed", success=True)

        async def close(self) -> None:
            return None

    runner = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, {"alive": True}),
        agent_factory=lambda **kw: _FallbackAgent(**kw),
        llm_factory=lambda m: object(),
    )

    resp = await runner.execute(_sample_request(), is_cancelled=lambda _: False)
    assert resp.executionStatus == EngineExecutionStatus.COMPLETED
    assert resp.summary == "Text-only completed"
    assert seen_use_vision == [None, False]


def test_http_execute_and_cancel_wiring(monkeypatch):
    monkeypatch.setenv("INTERNAL_SERVICE_TOKEN", "worker-secret")
    get_settings.cache_clear()

    chrome_alive = {"alive": True}

    class _FakeAgent:
        async def run(self, **kwargs: Any) -> _FakeHistory:
            return _FakeHistory(status="completed", text="Done via HTTP", success=True)

        async def close(self) -> None:
            return None

    fake_runner = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, chrome_alive),
        agent_factory=lambda **kw: _FakeAgent(),
        llm_factory=lambda m: object(),
    )
    app.dependency_overrides[get_agent_runner] = lambda: fake_runner
    try:
        client = TestClient(app)
        res = client.post(
            "/v1/execute",
            headers={"X-Internal-Token": "worker-secret"},
            json={
                "taskId": "tsk_http_1",
                "mode": "natural",
                "cdpWsUrl": "ws://chrome-1:9222/devtools/browser/1",
                "instruction": "Inspect order page",
                "model": {
                    "id": "mod_1",
                    "provider": "openai",
                    "modelName": "gpt-4o-mini",
                    "apiKey": "sk-test-token",
                },
                "limits": {"timeoutMs": 10000, "maxSteps": 3},
            },
        )
        assert res.status_code == 200
        body = res.json()
        assert body["executionStatus"] == "completed"
        assert body["summary"] == "Done via HTTP"

        prog_res = client.get(
            "/v1/tasks/tsk_http_1/progress",
            headers={"X-Internal-Token": "worker-secret"},
        )
        assert prog_res.status_code == 200
        assert prog_res.json()["running"] is False
    finally:
        app.dependency_overrides.clear()
        get_settings.cache_clear()


async def test_agent_runner_option_a_closes_new_tabs_and_protects_last_tab(monkeypatch):
    import app.agent_runner as ar_mod

    closed_targets: list[str] = []
    created_blank_calls: list[str] = []
    pages_state: list[dict[str, Any]] = [
        {"id": "TAB_BLANK", "type": "page", "url": "about:blank", "title": "about:blank"}
    ]

    class _MockResp:
        def __init__(self, status_code: int, payload: Any = None) -> None:
            self.status_code = status_code
            self._payload = payload

        @property
        def is_success(self) -> bool:
            return 200 <= self.status_code < 300

        def raise_for_status(self) -> None:
            if not self.is_success:
                raise RuntimeError(f"HTTP {self.status_code}")

        def json(self) -> Any:
            return self._payload

    def fake_get(url: str, timeout: float = 2.5) -> _MockResp:
        if url.endswith("/json/list"):
            return _MockResp(200, list(pages_state))
        if "/json/close/" in url:
            tid = url.rsplit("/", 1)[-1]
            closed_targets.append(tid)
            pages_state[:] = [p for p in pages_state if p["id"] != tid]
            return _MockResp(200, "Target is closing")
        return _MockResp(404)

    def fake_put(url: str, timeout: float = 2.5) -> _MockResp:
        created_blank_calls.append(url)
        pages_state.append(
            {"id": "TAB_FRESH_BLANK", "type": "page", "url": "about:blank", "title": ""}
        )
        return _MockResp(200, pages_state[-1])

    monkeypatch.setattr(ar_mod.httpx, "get", fake_get)
    monkeypatch.setattr(ar_mod.httpx, "put", fake_put)

    class _TabOpeningAgent:
        def __init__(self, *, text: str = "BTC is 7.6M JPY", open_tab: bool = True) -> None:
            self._text = text
            self._open_tab = open_tab

        async def run(self, **kwargs: Any) -> _FakeHistory:
            if self._open_tab:
                pages_state.append(
                    {
                        "id": "TAB_GOOGLE",
                        "type": "page",
                        "url": "https://www.google.com/search?q=bitcoin+price",
                        "title": "bitcoin price",
                    }
                )
            return _FakeHistory(status="completed", text=self._text, success=True)

        async def close(self) -> None:
            return None

    # 1. Option A default (closeTabOnComplete=None): closes newly opened TAB_GOOGLE, keeps TAB_BLANK
    runner1 = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, {"alive": True}),
        agent_factory=lambda **kw: _TabOpeningAgent(),
        llm_factory=lambda m: object(),
    )
    resp1 = await runner1.execute(_sample_request(), is_cancelled=lambda _: False)
    assert resp1.executionStatus == EngineExecutionStatus.COMPLETED
    assert closed_targets == ["TAB_GOOGLE"]
    assert [p["id"] for p in pages_state] == ["TAB_BLANK"]

    # 2. NEEDS_HUMAN preserves newly opened tab for human intervention
    closed_targets.clear()
    runner2 = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, {"alive": True}),
        agent_factory=lambda **kw: _TabOpeningAgent(text="[NEEDS_HUMAN:login_required] Sign in"),
        llm_factory=lambda m: object(),
    )
    resp2 = await runner2.execute(_sample_request(), is_cancelled=lambda _: False)
    assert resp2.executionStatus == EngineExecutionStatus.NEEDS_HUMAN
    assert closed_targets == []
    assert [p["id"] for p in pages_state] == ["TAB_BLANK", "TAB_GOOGLE"]

    # 3. closeTabOnComplete=False keeps newly opened tab
    pages_state[:] = [{"id": "TAB_BLANK", "type": "page", "url": "about:blank", "title": ""}]
    resp3 = await runner1.execute(
        _sample_request(closeTabOnComplete=False),
        is_cancelled=lambda _: False,
    )
    assert resp3.executionStatus == EngineExecutionStatus.COMPLETED
    assert closed_targets == []
    assert [p["id"] for p in pages_state] == ["TAB_BLANK", "TAB_GOOGLE"]

    # 4. closeTabOnComplete=True on single non-blank tab opens fresh about:blank before closing it
    pages_state[:] = [
        {"id": "TAB_ONLY", "type": "page", "url": "https://example.com", "title": "Ex"}
    ]
    runner4 = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, {"alive": True}),
        agent_factory=lambda **kw: _TabOpeningAgent(open_tab=False),
        llm_factory=lambda m: object(),
    )
    resp4 = await runner4.execute(
        _sample_request(closeTabOnComplete=True),
        is_cancelled=lambda _: False,
    )
    assert resp4.executionStatus == EngineExecutionStatus.COMPLETED
    assert len(created_blank_calls) == 1
    assert closed_targets == ["TAB_ONLY"]
    assert [p["id"] for p in pages_state] == ["TAB_FRESH_BLANK"]


async def test_agent_runner_target_missing_tab_and_new_tab_metadata(monkeypatch):
    import app.agent_runner as ar_mod

    pages_state: list[dict[str, Any]] = [
        {"id": "TAB_OLD", "type": "page", "url": "https://old.example", "title": "Old"}
    ]

    class _MockResp:
        def __init__(self, status_code: int, payload: Any = None) -> None:
            self.status_code = status_code
            self._payload = payload

        @property
        def is_success(self) -> bool:
            return 200 <= self.status_code < 300

        def raise_for_status(self) -> None:
            if not self.is_success:
                raise RuntimeError(f"HTTP {self.status_code}")

        def json(self) -> Any:
            return self._payload

    def fake_get(url: str, timeout: float = 2.5) -> _MockResp:
        if url.endswith("/json/list"):
            return _MockResp(200, list(pages_state))
        if "/json/close/" in url:
            tid = url.rsplit("/", 1)[-1]
            pages_state[:] = [p for p in pages_state if p["id"] != tid]
            return _MockResp(200, "closing")
        return _MockResp(404)

    monkeypatch.setattr(ar_mod.httpx, "get", fake_get)

    class _NewTabAgent:
        async def run(self, **kwargs: Any) -> _FakeHistory:
            pages_state.append(
                {
                    "id": "TAB_NEW",
                    "type": "page",
                    "url": "https://new.example",
                    "title": "New Page",
                }
            )
            return _FakeHistory(status="completed", text="Opened new tab", success=True)

        async def close(self) -> None:
            return None

    runner = AgentRunner(
        browser_factory=lambda cdp_url: _FakeBrowser(cdp_url, {"alive": True}),
        agent_factory=lambda **kw: _NewTabAgent(),
        llm_factory=lambda m: object(),
    )

    # 1. Missing targetId with tabStrategy=target must fail fast with ELEMENT_NOT_FOUND
    missing_resp = await runner.execute(
        _sample_request(tabStrategy="target", targetId="NON_EXISTENT"),
        is_cancelled=lambda _: False,
    )
    assert missing_resp.executionStatus == EngineExecutionStatus.FAILED
    assert missing_resp.errorCode == ErrorCode.ELEMENT_NOT_FOUND

    # 2. tabStrategy=new reports newly opened tab's metadata even if TAB_OLD already existed
    new_resp = await runner.execute(
        _sample_request(tabStrategy="new", closeTabOnComplete=False),
        is_cancelled=lambda _: False,
    )
    assert new_resp.executionStatus == EngineExecutionStatus.COMPLETED
    assert new_resp.targetId == "TAB_NEW"
    assert new_resp.finalUrl == "https://new.example"
    assert new_resp.pageTitle == "New Page"
