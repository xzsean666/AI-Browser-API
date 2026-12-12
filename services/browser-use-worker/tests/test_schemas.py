from app.schemas import (
    EngineExecuteRequest,
    EngineExecuteResponse,
    EngineExecutionStatus,
    EngineMode,
    ErrorCode,
    HumanReason,
    ModelProvider,
)


def test_enum_parity_with_ts_contracts() -> None:
    expected_error_codes = {
        "LOGIN_EXPIRED",
        "LOGIN_REQUIRED",
        "PERMISSION_DENIED",
        "CAPTCHA_REQUIRED",
        "MFA_REQUIRED",
        "SENSITIVE_ACTION_BLOCKED",
        "HUMAN_REJECTED",
        "NETWORK_ERROR",
        "PAGE_LOAD_FAILED",
        "ELEMENT_NOT_FOUND",
        "ACTION_FAILED",
        "SITE_ERROR",
        "TASK_TIMEOUT",
        "TASK_CANCELLED",
        "TASK_GOAL_NOT_MET",
        "CHROME_UNAVAILABLE",
        "ENGINE_ERROR",
        "MODEL_ERROR",
        "VALIDATION_ERROR",
        "UNKNOWN_ERROR",
    }
    assert {e.value for e in ErrorCode} == expected_error_codes
    assert {p.value for p in ModelProvider} == {
        "openai",
        "deepseek",
        "gemini",
        "qwen",
        "nvidia",
        "openai_compatible",
    }
    assert {s.value for s in EngineExecutionStatus} == {
        "completed",
        "failed",
        "needs_human",
        "cancelled",
        "timeout",
    }
    assert {r.value for r in HumanReason} == {
        "login_required",
        "login_expired",
        "captcha_required",
        "mfa_required",
        "sensitive_action",
        "human_requested",
    }


def test_execute_request_and_response_models() -> None:
    req = EngineExecuteRequest(
        taskId="tsk_01",
        mode=EngineMode.NATURAL,
        cdpWsUrl="ws://chrome-1:9222/devtools/browser/abc",
        instruction="Extract top 5 items",
        model={
            "id": "mod_1",
            "provider": "deepseek",
            "modelName": "deepseek-chat",
            "apiKey": "sk-test",
        },
        limits={"timeoutMs": 60000, "maxSteps": 20},
    )
    assert req.tabStrategy.value == "active"

    resp = EngineExecuteResponse(
        taskId="tsk_01",
        executionStatus=EngineExecutionStatus.COMPLETED,
        summary="Done",
        artifacts=[
            {
                "type": "screenshot",
                "mimeType": "image/png",
                "filename": "final.png",
                "contentBase64": "aGVsbG8=",
            }
        ],
    )
    assert resp.artifacts[0].filename == "final.png"
