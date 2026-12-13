from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import re
import shutil
import tempfile
import time
from collections.abc import Callable
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import httpx
from browser_use import Agent, Browser
from pydantic_ai import StructuredDict

from app.artifacts import (
    cdp_ws_to_http_base,
    collect_agent_artifacts,
    extract_last_message_screenshot,
)
from app.llm_factory import LlmConfigError, create_llm, redact_secret
from app.schemas import (
    EngineExecuteRequest,
    EngineExecuteResponse,
    EngineExecutionStatus,
    ErrorCode,
    ExecutionLogEntry,
    HumanReason,
    TabStrategy,
)

logger = logging.getLogger(__name__)

_NEEDS_HUMAN_TAG_RE = re.compile(r"\[NEEDS_HUMAN:([a-z_]+)\]", re.IGNORECASE)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _parse_human_reason_name(raw: str) -> HumanReason:
    normalized = raw.strip().lower()
    for member in HumanReason:
        if member.value == normalized:
            return member
    return HumanReason.HUMAN_REQUESTED


def detect_human_signal(
    *,
    text: str,
    sensitive_actions: list[str] | None = None,
    execution_finished_cleanly: bool = False,
    approved: bool = False,
) -> tuple[HumanReason, str] | None:
    """Detect whether execution must pause for human login, verification, or sensitive approval."""
    if not text:
        return None

    tag_match = _NEEDS_HUMAN_TAG_RE.search(text)
    if tag_match:
        reason = _parse_human_reason_name(tag_match.group(1))
        return reason, text.strip()

    lowered = text.lower()

    if any(
        kw in lowered
        for kw in (
            "captcha",
            "verify you are human",
            "recaptcha",
            "hcaptcha",
            "cloudflare turnstile",
            "anti-bot challenge",
        )
    ):
        blocked_hints = ("blocked", "unsolved", "waiting")
        if not execution_finished_cleanly or any(h in lowered for h in blocked_hints):
            return HumanReason.CAPTCHA_REQUIRED, text.strip()

    if any(
        kw in lowered
        for kw in (
            "mfa required",
            "2fa required",
            "two-factor authentication",
            "one-time password",
            "verification code required",
            "authenticator code",
            "enter otp",
        )
    ):
        return HumanReason.MFA_REQUIRED, text.strip()

    login_expired_hints = (
        "session expired",
        "login expired",
        "re-authenticate",
        "reauthentication",
    )
    if any(kw in lowered for kw in login_expired_hints):
        return HumanReason.LOGIN_EXPIRED, text.strip()

    if any(
        kw in lowered
        for kw in (
            "login required",
            "please log in",
            "sign in required",
            "authentication required",
            "must be signed in",
        )
    ):
        return HumanReason.LOGIN_REQUIRED, text.strip()

    if not approved:
        for action in sensitive_actions or []:
            token = action.strip().lower()
            if token and re.search(rf"(?<![a-z0-9]){re.escape(token)}(?![a-z0-9])", lowered):
                return (
                    HumanReason.SENSITIVE_ACTION,
                    f"Sensitive action '{action}' requires explicit operator approval",
                )

    return None


def _build_extend_system_message(request: EngineExecuteRequest) -> str:
    rules = [
        "You are attached to an already-running managed Chrome session via CDP.",
        (
            "In the Python REPL, use built-in globals directly (goto_url, page_info, js, "
            "click_at_xy, type_text) without importing nonexistent helper modules. "
            "Note: js(expr) returns the expression's return value (do NOT use console.log); "
            "e.g. js('document.body.innerText') or js('(() => { ...; return result; })()')."
        ),
        (
            "Never attempt to solve, bypass, or automate CAPTCHAs, "
            "'verify you are human' challenges, or MFA prompts."
        ),
        (
            "If login is required/expired, output `[NEEDS_HUMAN:login_required]` or "
            "`[NEEDS_HUMAN:login_expired]` and stop immediately."
        ),
        (
            "If a CAPTCHA or human challenge appears, output "
            "`[NEEDS_HUMAN:captcha_required]` and stop immediately."
        ),
        "If MFA/OTP is requested, output `[NEEDS_HUMAN:mfa_required]` and stop immediately.",
    ]
    if request.tabStrategy == TabStrategy.NEW:
        rules.append("Open a new tab first using `new_tab(...)` before interacting.")
    elif request.tabStrategy == TabStrategy.TARGET and request.targetId:
        rules.append(
            f"Switch to existing tab target_id={request.targetId!r} "
            f"using `switch_tab({request.targetId!r})` first."
        )
    is_approved = bool(request.resumeContext and request.resumeContext.approved)
    if request.resumeContext:
        ctx = request.resumeContext
        resume_parts: list[str] = [
            "This task is RESUMING after human intervention on the existing browser session."
        ]
        if ctx.finalUrl:
            resume_parts.append(f"Previous paused URL: {ctx.finalUrl}.")
        if ctx.humanNote:
            resume_parts.append(f"Human operator note: {ctx.humanNote}.")
        if is_approved:
            resume_parts.append(
                "The operator EXPLICITLY APPROVED the pending sensitive action. "
                "Proceed to complete the goal without pausing again for that approved action."
            )
        else:
            resume_parts.append(
                "Continue from the current browser state without restarting completed steps."
            )
        rules.append(" ".join(resume_parts))

    if request.sensitiveActions and not is_approved:
        actions_list = ", ".join(request.sensitiveActions)
        rules.append(
            f"Before executing any sensitive action ({actions_list}), DO NOT trigger it; "
            "stop immediately and output `[NEEDS_HUMAN:sensitive_action]` "
            "describing the pending action."
        )
    return "\n".join(rules)


def _extract_logs_from_messages(messages: list[Any] | None) -> list[ExecutionLogEntry]:
    logs: list[ExecutionLogEntry] = []
    if not messages:
        return logs
    step = 0
    for msg in messages:
        parts = getattr(msg, "parts", None) or []
        for part in parts:
            tool_name = getattr(part, "tool_name", None)
            if not tool_name:
                continue
            step += 1
            args = getattr(part, "args", None)
            detail = str(args)[:240] if args is not None else None
            logs.append(
                ExecutionLogEntry(
                    step=step,
                    timestamp=_now_iso(),
                    action=str(tool_name),
                    status="ok",
                    detail=detail,
                )
            )
    return logs


def _list_cdp_pages(cdp_ws_url: str) -> list[dict[str, Any]] | None:
    """Best-effort fetch of open page targets from Chrome's /json/list HTTP endpoint."""
    http_base = cdp_ws_to_http_base(cdp_ws_url)
    if not http_base or not http_base.startswith(("http://", "https://")):
        return None
    try:
        resp = httpx.get(f"{http_base}/json/list", timeout=2.5)
        resp.raise_for_status()
        targets = resp.json()
    except Exception:
        return None
    if not isinstance(targets, list):
        return None
    return [t for t in targets if isinstance(t, dict) and t.get("type") == "page"]


def _inspect_cdp_metadata(
    cdp_ws_url: str,
    preferred_target_id: str | None,
    *,
    initial_page_ids: list[str] | None = None,
    tab_strategy: TabStrategy | None = None,
) -> dict[str, Any]:
    """Best-effort read of active tab metadata from Chrome's /json/list HTTP endpoint."""
    pages = _list_cdp_pages(cdp_ws_url)
    if not pages:
        return {}
    selected = next((p for p in pages if p.get("id") == preferred_target_id), None)
    if not selected and tab_strategy == TabStrategy.NEW and initial_page_ids is not None:
        initial_set = set(initial_page_ids)
        new_pages = [p for p in pages if p.get("id") not in initial_set]
        if new_pages:
            selected = next(
                (p for p in new_pages if not str(p.get("url") or "").startswith("about:")),
                new_pages[-1],
            )
    if not selected:
        selected = next(
            (p for p in pages if not str(p.get("url") or "").startswith("about:")),
            pages[0],
        )
    return {
        "targetId": selected.get("id"),
        "finalUrl": selected.get("url"),
        "pageTitle": selected.get("title"),
    }


def _cleanup_cdp_tabs(
    cdp_ws_url: str,
    *,
    initial_page_ids: list[str],
    used_target_id: str | None,
    close_tab_on_complete: bool | None,
) -> None:
    """Closes tabs opened during the task (and optionally the used tab), preserving >= 1 tab."""
    if close_tab_on_complete is False:
        return
    http_base = cdp_ws_to_http_base(cdp_ws_url)
    if not http_base or not http_base.startswith(("http://", "https://")):
        return
    current_pages = _list_cdp_pages(cdp_ws_url)
    if not current_pages:
        return

    current_ids = [str(p["id"]) for p in current_pages if p.get("id")]
    if not current_ids:
        return

    initial_set = set(initial_page_ids)
    targets_to_close = [pid for pid in current_ids if pid not in initial_set]
    if (
        close_tab_on_complete is True
        and used_target_id
        and used_target_id in current_ids
        and used_target_id not in targets_to_close
    ):
        targets_to_close.append(used_target_id)

    if not targets_to_close:
        return

    page_by_id = {str(p.get("id")): p for p in current_pages if p.get("id")}
    remaining = len(current_ids)
    for tid in targets_to_close:
        if remaining <= 1:
            if close_tab_on_complete is True:
                page_url = str(page_by_id.get(tid, {}).get("url") or "")
                if page_url == "about:blank":
                    break
                try:
                    new_resp = httpx.put(f"{http_base}/json/new?about:blank", timeout=2.5)
                    if new_resp.status_code == 405:
                        new_resp = httpx.get(f"{http_base}/json/new?about:blank", timeout=2.5)
                    if not new_resp.is_success:
                        break
                    remaining += 1
                except Exception:
                    break
            else:
                break
        try:
            close_resp = httpx.get(f"{http_base}/json/close/{tid}", timeout=2.5)
            if close_resp.is_success:
                remaining -= 1
        except Exception as close_exc:
            logger.debug("Failed to close CDP tab %s: %s", tid, close_exc)


def _is_multimodal_error(text: str | None) -> bool:
    if not text:
        return False
    lowered = text.lower()
    return (
        "multimodal" in lowered
        or "image_url" in lowered
        or "does not support image" in lowered
        or "vision is not enabled" in lowered
    )


def _try_parse_json_data(
    text: str | None,
    structured_output: Any,
) -> dict[str, Any] | list[Any] | str | None:
    if structured_output is not None:
        if hasattr(structured_output, "model_dump"):
            return structured_output.model_dump()
        if isinstance(structured_output, (dict, list, str)):
            return structured_output
        return str(structured_output)
    if not text:
        return None
    stripped = text.strip()
    if stripped.startswith("{") or stripped.startswith("["):
        try:
            parsed = json.loads(stripped)
            if isinstance(parsed, (dict, list)):
                return parsed
        except ValueError:
            pass
    return None


class AgentRunner:
    """Executes natural-language browser automation tasks against a Chrome CDP session."""

    def __init__(
        self,
        *,
        browser_factory: Callable[..., Any] | None = None,
        agent_factory: Callable[..., Any] | None = None,
        llm_factory: Callable[[Any], Any] | None = None,
    ) -> None:
        self._browser_factory = browser_factory or (
            lambda cdp_url: Browser(cdp_url=cdp_url, keep_alive=True)
        )
        self._agent_factory = agent_factory or self._default_agent_factory
        self._llm_factory = llm_factory or create_llm

    @staticmethod
    def _default_agent_factory(
        *,
        task: str,
        llm: Any,
        browser: Any,
        extend_system_message: str,
        workspace: str,
        output_model_schema: Any = None,
        use_vision: bool | None = None,
    ) -> Any:
        kwargs: dict[str, Any] = {
            "task": task,
            "llm": llm,
            "browser": browser,
            "extend_system_message": extend_system_message,
            "workspace": workspace,
            "judge": False,
        }
        if output_model_schema is not None:
            kwargs["output_model_schema"] = output_model_schema
        if use_vision is not None:
            kwargs["use_vision"] = use_vision
        return Agent(**kwargs)

    async def execute(
        self,
        request: EngineExecuteRequest,
        *,
        is_cancelled: Callable[[str], bool],
        on_progress: Callable[[dict[str, Any]], None] | None = None,
    ) -> EngineExecuteResponse:
        if is_cancelled(request.taskId):
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.CANCELLED,
                errorCode=ErrorCode.TASK_CANCELLED,
                errorMessage="Task was cancelled prior to execution",
            )

        if not request.instruction or not request.instruction.strip():
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.FAILED,
                errorCode=ErrorCode.VALIDATION_ERROR,
                errorMessage="instruction is required for natural mode",
            )

        if request.model is None:
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.FAILED,
                errorCode=ErrorCode.VALIDATION_ERROR,
                errorMessage="model credentials payload is required for natural mode",
            )

        secret = request.model.apiKey

        try:
            llm = self._llm_factory(request.model)
        except LlmConfigError as exc:
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.FAILED,
                errorCode=ErrorCode.MODEL_ERROR,
                errorMessage=redact_secret(str(exc), secret),
            )
        except Exception as exc:
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.FAILED,
                errorCode=ErrorCode.MODEL_ERROR,
                errorMessage=redact_secret(f"Model initialization error: {exc}", secret),
            )

        output_schema = (
            StructuredDict(request.extractionSchema) if request.extractionSchema else None
        )
        workspace_dir = Path(tempfile.mkdtemp(prefix=f"bu-{request.taskId}-"))
        browser = None
        agent = None
        run_task: asyncio.Task[Any] | None = None
        cancel_watcher: asyncio.Task[None] | None = None
        need_initial_pages = (
            request.closeTabOnComplete is not False
            or request.tabStrategy in (TabStrategy.NEW, TabStrategy.TARGET)
        )
        initial_pages = (
            await asyncio.to_thread(_list_cdp_pages, request.cdpWsUrl)
            if need_initial_pages
            else None
        )
        initial_page_ids = (
            [str(p["id"]) for p in initial_pages if p.get("id")]
            if initial_pages is not None
            else None
        )
        if (
            request.tabStrategy == TabStrategy.TARGET
            and request.targetId
            and initial_page_ids is not None
            and request.targetId not in initial_page_ids
        ):
            shutil.rmtree(workspace_dir, ignore_errors=True)
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.FAILED,
                errorCode=ErrorCode.ELEMENT_NOT_FOUND,
                errorMessage=f"Requested tab '{request.targetId}' not found",
            )
        used_target_id: str | None = request.targetId
        preserve_tabs = False

        try:
            browser = self._browser_factory(cdp_url=request.cdpWsUrl)
            if request.tabStrategy == TabStrategy.TARGET and request.targetId:
                browser._agent_tab = request.targetId

            timeout_s = max(1.0, float(request.limits.timeoutMs) / 1000.0)
            started_mono = time.monotonic()
            extend_sys_msg = _build_extend_system_message(request)

            async def _run_agent(use_vision_override: bool | None = None) -> Any:
                nonlocal agent, run_task, cancel_watcher
                run_timeout = (
                    timeout_s
                    if use_vision_override is None
                    else max(5.0, timeout_s - (time.monotonic() - started_mono))
                )
                factory_kwargs: dict[str, Any] = {
                    "task": request.instruction,
                    "llm": llm,
                    "browser": browser,
                    "extend_system_message": extend_sys_msg,
                    "workspace": str(workspace_dir),
                    "output_model_schema": output_schema,
                }
                if use_vision_override is not None:
                    factory_kwargs["use_vision"] = use_vision_override
                agent = self._agent_factory(**factory_kwargs)
                run_task = asyncio.create_task(
                    agent.run(max_steps=request.limits.maxSteps, timeout=run_timeout)
                )

                async def _watch_cancel() -> None:
                    last_sig: tuple[int, str | None] | None = None
                    while not run_task.done():
                        if is_cancelled(request.taskId):
                            run_task.cancel()
                            return
                        if on_progress is not None and agent is not None:
                            rec = getattr(getattr(agent, "_reports", None), "rec", None)
                            if rec is not None:
                                steps = getattr(rec, "steps", None) or []
                                where = getattr(rec, "where", None)
                                sig = (len(steps), str(where) if where else None)
                                if sig != last_sig:
                                    last_sig = sig
                                    logs: list[ExecutionLogEntry] = []
                                    for idx, s in enumerate(steps, start=1):
                                        helpers = list(getattr(s, "helpers", None) or [])
                                        tools = list(getattr(s, "tools", None) or [])
                                        host = getattr(s, "host", None)
                                        err = getattr(s, "err", None)
                                        act_name = (
                                            ", ".join(helpers)
                                            if helpers
                                            else (", ".join(tools) if tools else "ai_step")
                                        )
                                        detail_parts = []
                                        if host:
                                            detail_parts.append(str(host))
                                        if err:
                                            detail_parts.append(f"err={err}")
                                        logs.append(
                                            ExecutionLogEntry(
                                                step=idx,
                                                timestamp=_now_iso(),
                                                action=act_name,
                                                status="error" if err else "ok",
                                                detail=" · ".join(detail_parts)
                                                if detail_parts
                                                else None,
                                            )
                                        )
                                    cur_step = len(steps)
                                    if where == "model":
                                        phase_label = "Thinking (LLM)"
                                    elif where == "cell":
                                        phase_label = "Executing browser action"
                                    else:
                                        phase_label = "Running"
                                    last_detail = (
                                        logs[-1].detail or logs[-1].action
                                        if logs
                                        else "Initializing AI agent"
                                    )
                                    act_label = where or (logs[-1].action if logs else "ai_step")
                                    max_steps = request.limits.maxSteps
                                    detail_msg = (
                                        f"Step {cur_step}/{max_steps} "
                                        f"({phase_label}): {last_detail}"
                                    )
                                    on_progress(
                                        {
                                            "taskId": request.taskId,
                                            "running": True,
                                            "step": cur_step,
                                            "maxSteps": max_steps,
                                            "action": act_label,
                                            "detail": detail_msg,
                                            "logs": logs,
                                            "updatedAt": _now_iso(),
                                        }
                                    )
                        await asyncio.sleep(0.25)

                cancel_watcher = asyncio.create_task(_watch_cancel())
                try:
                    return await run_task
                finally:
                    if cancel_watcher is not None and not cancel_watcher.done():
                        cancel_watcher.cancel()
                        with contextlib.suppress(BaseException):
                            await cancel_watcher
                        cancel_watcher = None

            try:
                history = await _run_agent()
            except Exception as first_exc:
                if _is_multimodal_error(redact_secret(str(first_exc), secret)):
                    if agent is not None and hasattr(agent, "close"):
                        with contextlib.suppress(Exception):
                            await agent.close()
                        agent = None
                    history = await _run_agent(use_vision_override=False)
                else:
                    raise

            raw_error_check = getattr(history, "error", None)
            if (
                str(getattr(history, "status", "")).lower() == "error" or raw_error_check
            ) and _is_multimodal_error(
                redact_secret(str(raw_error_check or getattr(history, "text", "") or ""), secret)
            ):
                if agent is not None and hasattr(agent, "close"):
                    with contextlib.suppress(Exception):
                        await agent.close()
                    agent = None
                history = await _run_agent(use_vision_override=False)

            messages = getattr(history, "messages", []) or []
            exec_logs = _extract_logs_from_messages(messages)
            status_str = str(getattr(history, "status", "completed")).lower()
            raw_text = str(getattr(history, "text", "") or "")
            raw_error = getattr(history, "error", None)
            combined_diag = "\n".join(filter(None, [raw_text, str(raw_error or "")]))

            tab_meta = await asyncio.to_thread(
                _inspect_cdp_metadata,
                request.cdpWsUrl,
                request.targetId,
                initial_page_ids=initial_page_ids,
                tab_strategy=request.tabStrategy,
            )
            used_target_id = tab_meta.get("targetId") or request.targetId
            screenshot_bytes = extract_last_message_screenshot(messages)
            if not screenshot_bytes and browser is not None and hasattr(browser, "_screenshot"):
                with contextlib.suppress(Exception):
                    screenshot_bytes = await asyncio.to_thread(browser._screenshot, 5.0)
            artifacts = collect_agent_artifacts(
                task_id=request.taskId,
                screenshot_bytes=screenshot_bytes,
                page_text_snippet=raw_text or None,
                workspace=workspace_dir,
                execution_log=exec_logs,
            )

            is_approved = bool(request.resumeContext and request.resumeContext.approved)
            clean_finish = (
                status_str == "completed" and getattr(history, "success", True) is not False
            )
            signal = detect_human_signal(
                text=combined_diag,
                sensitive_actions=request.sensitiveActions,
                execution_finished_cleanly=clean_finish,
                approved=is_approved,
            )
            if signal is not None:
                preserve_tabs = True
                reason, detail = signal
                cleaned_detail = _NEEDS_HUMAN_TAG_RE.sub("", detail).strip() or reason.value
                exec_logs.append(
                    ExecutionLogEntry(
                        step=len(exec_logs) + 1,
                        timestamp=_now_iso(),
                        action="human_gate",
                        status="paused",
                        detail=redact_secret(cleaned_detail, secret),
                    )
                )
                return EngineExecuteResponse(
                    taskId=request.taskId,
                    executionStatus=EngineExecutionStatus.NEEDS_HUMAN,
                    humanReason=reason,
                    targetId=tab_meta.get("targetId") or request.targetId,
                    finalUrl=tab_meta.get("finalUrl"),
                    pageTitle=tab_meta.get("pageTitle"),
                    pageTextSnippet=redact_secret(raw_text[:2000], secret) if raw_text else None,
                    summary=redact_secret(cleaned_detail, secret),
                    artifacts=artifacts,
                    executionLog=exec_logs,
                )

            if status_str == "timeout":
                return EngineExecuteResponse(
                    taskId=request.taskId,
                    executionStatus=EngineExecutionStatus.TIMEOUT,
                    errorCode=ErrorCode.TASK_TIMEOUT,
                    errorMessage=redact_secret(str(raw_error or "Agent run timed out"), secret),
                    targetId=tab_meta.get("targetId") or request.targetId,
                    finalUrl=tab_meta.get("finalUrl"),
                    pageTitle=tab_meta.get("pageTitle"),
                    pageTextSnippet=redact_secret(raw_text[:2000], secret) if raw_text else None,
                    artifacts=artifacts,
                    executionLog=exec_logs,
                )

            if status_str == "error" or raw_error:
                err_msg = redact_secret(
                    str(raw_error or raw_text or "Agent execution failed"), secret
                )
                err_code = (
                    ErrorCode.CHROME_UNAVAILABLE
                    if "could not connect" in err_msg.lower()
                    else ErrorCode.ENGINE_ERROR
                )
                return EngineExecuteResponse(
                    taskId=request.taskId,
                    executionStatus=EngineExecutionStatus.FAILED,
                    errorCode=err_code,
                    errorMessage=err_msg,
                    targetId=tab_meta.get("targetId") or request.targetId,
                    finalUrl=tab_meta.get("finalUrl"),
                    pageTitle=tab_meta.get("pageTitle"),
                    artifacts=artifacts,
                    executionLog=exec_logs,
                )

            if status_str == "max_steps" or getattr(history, "success", None) is False:
                return EngineExecuteResponse(
                    taskId=request.taskId,
                    executionStatus=EngineExecutionStatus.FAILED,
                    errorCode=ErrorCode.TASK_GOAL_NOT_MET,
                    errorMessage=redact_secret(
                        raw_text or "Agent did not complete goal within step budget",
                        secret,
                    ),
                    targetId=tab_meta.get("targetId") or request.targetId,
                    finalUrl=tab_meta.get("finalUrl"),
                    pageTitle=tab_meta.get("pageTitle"),
                    pageTextSnippet=redact_secret(raw_text[:2000], secret) if raw_text else None,
                    summary=redact_secret(raw_text, secret) if raw_text else None,
                    artifacts=artifacts,
                    executionLog=exec_logs,
                )

            structured = getattr(history, "structured_output", None)
            parsed_data = _try_parse_json_data(raw_text, structured)

            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.COMPLETED,
                targetId=tab_meta.get("targetId") or request.targetId,
                finalUrl=tab_meta.get("finalUrl"),
                pageTitle=tab_meta.get("pageTitle"),
                pageTextSnippet=redact_secret(raw_text[:2000], secret) if raw_text else None,
                summary=redact_secret(raw_text or "Completed browser-use task", secret),
                data=parsed_data,
                artifacts=artifacts,
                executionLog=exec_logs,
            )

        except asyncio.CancelledError:
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.CANCELLED,
                errorCode=ErrorCode.TASK_CANCELLED,
                errorMessage="Task execution cancelled",
            )
        except TimeoutError:
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.TIMEOUT,
                errorCode=ErrorCode.TASK_TIMEOUT,
                errorMessage="Task timed out",
            )
        except Exception as exc:
            err_msg = redact_secret(str(exc), secret)
            signal = detect_human_signal(
                text=err_msg,
                sensitive_actions=request.sensitiveActions,
                execution_finished_cleanly=False,
                approved=bool(request.resumeContext and request.resumeContext.approved),
            )
            if signal is not None:
                preserve_tabs = True
                reason, detail = signal
                return EngineExecuteResponse(
                    taskId=request.taskId,
                    executionStatus=EngineExecutionStatus.NEEDS_HUMAN,
                    humanReason=reason,
                    summary=redact_secret(detail, secret),
                )
            lowered = err_msg.lower()
            code = (
                ErrorCode.CHROME_UNAVAILABLE
                if ("cdp" in lowered and "connect" in lowered)
                else ErrorCode.ENGINE_ERROR
            )
            return EngineExecuteResponse(
                taskId=request.taskId,
                executionStatus=EngineExecutionStatus.FAILED,
                errorCode=code,
                errorMessage=err_msg,
            )
        finally:
            if cancel_watcher is not None and not cancel_watcher.done():
                cancel_watcher.cancel()
                with contextlib.suppress(BaseException):
                    await cancel_watcher
            # Only detach REPL and local IPC daemon cleanly; remote Chrome stays alive (ADR-009).
            if agent is not None and hasattr(agent, "close"):
                try:
                    await agent.close()
                except Exception as close_exc:
                    logger.debug("Agent close error (ignored): %s", close_exc)
            if browser is not None and hasattr(browser, "stop"):
                try:
                    await browser.stop()
                except Exception as stop_exc:
                    logger.debug("Browser daemon stop error (ignored): %s", stop_exc)
            if (
                not preserve_tabs
                and request.closeTabOnComplete is not False
                and initial_page_ids is not None
            ):
                with contextlib.suppress(Exception):
                    await asyncio.to_thread(
                        _cleanup_cdp_tabs,
                        request.cdpWsUrl,
                        initial_page_ids=initial_page_ids,
                        used_target_id=used_target_id,
                        close_tab_on_complete=request.closeTabOnComplete,
                    )
            shutil.rmtree(workspace_dir, ignore_errors=True)
