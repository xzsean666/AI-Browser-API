from __future__ import annotations

from typing import Any
from urllib.parse import urlparse

from browser_use import ChatGoogle, ChatOpenAI

from app.schemas import EngineModelPayload, ModelProvider

DEFAULT_BASE_URLS: dict[ModelProvider, str] = {
    ModelProvider.DEEPSEEK: "https://api.deepseek.com/v1",
    ModelProvider.QWEN: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    ModelProvider.NVIDIA: "https://integrate.api.nvidia.com/v1",
}


class LlmConfigError(ValueError):
    """Raised when per-request model configuration is invalid or unsupported."""


def redact_secret(text: str, secret: str | None) -> str:
    """Redact any occurrence of an API key or sensitive token from diagnostic text."""
    if not text or not secret or not secret.strip():
        return text
    cleaned = text.replace(secret, "[REDACTED]")
    stripped = secret.strip()
    if stripped and stripped != secret:
        cleaned = cleaned.replace(stripped, "[REDACTED]")
    return cleaned


def _validate_base_url(base_url: str | None, api_key: str) -> str | None:
    if base_url is None:
        return None
    cleaned = base_url.strip()
    if not cleaned:
        return None
    try:
        parsed = urlparse(cleaned)
    except Exception as exc:
        raise LlmConfigError(redact_secret(f"Invalid model baseUrl: {exc}", api_key)) from None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise LlmConfigError("Model baseUrl must be a valid http or https URL")
    return cleaned


def create_llm(model: EngineModelPayload) -> Any:
    """Build a Browser-Use 1.x LLM client from transient decrypted credentials."""
    api_key = model.apiKey.strip()
    model_name = model.modelName.strip()

    if not api_key:
        raise LlmConfigError("Model apiKey must be non-empty")
    if not model_name:
        raise LlmConfigError("Model modelName must be non-empty")

    base_url = _validate_base_url(model.baseUrl, api_key)

    try:
        if model.provider == ModelProvider.OPENAI:
            return ChatOpenAI(model=model_name, api_key=api_key, base_url=base_url)

        if model.provider in (ModelProvider.DEEPSEEK, ModelProvider.QWEN, ModelProvider.NVIDIA):
            resolved_url = base_url or DEFAULT_BASE_URLS[model.provider]
            return ChatOpenAI(model=model_name, api_key=api_key, base_url=resolved_url)

        if model.provider == ModelProvider.OPENAI_COMPATIBLE:
            if not base_url:
                raise LlmConfigError("baseUrl is required for provider 'openai_compatible'")
            return ChatOpenAI(model=model_name, api_key=api_key, base_url=base_url)

        if model.provider == ModelProvider.GEMINI:
            if base_url and "/openai" in base_url:
                return ChatOpenAI(model=model_name, api_key=api_key, base_url=base_url)
            return ChatGoogle(model=model_name, api_key=api_key)

        raise LlmConfigError(f"Unsupported model provider: {model.provider}")
    except LlmConfigError:
        raise
    except Exception as exc:
        safe_msg = redact_secret(f"Failed to initialize LLM client: {exc}", api_key)
        raise LlmConfigError(safe_msg) from None
