import pytest

from app.llm_factory import DEFAULT_BASE_URLS, LlmConfigError, create_llm, redact_secret
from app.schemas import EngineModelPayload, ModelProvider


def test_create_llm_maps_all_providers_without_leaking_key():
    openai_llm = create_llm(
        EngineModelPayload(
            id="mod_1",
            provider=ModelProvider.OPENAI,
            modelName="gpt-4o-mini",
            apiKey="sk-openai-secret-123",
        )
    )
    assert openai_llm.model == "gpt-4o-mini"

    deepseek_llm = create_llm(
        EngineModelPayload(
            id="mod_2",
            provider=ModelProvider.DEEPSEEK,
            modelName="deepseek-chat",
            apiKey="sk-deepseek-secret-456",
        )
    )
    assert deepseek_llm.base_url == DEFAULT_BASE_URLS[ModelProvider.DEEPSEEK]

    qwen_llm = create_llm(
        EngineModelPayload(
            id="mod_3",
            provider=ModelProvider.QWEN,
            modelName="qwen-plus",
            apiKey="sk-qwen-secret-789",
        )
    )
    assert qwen_llm.base_url == DEFAULT_BASE_URLS[ModelProvider.QWEN]

    nvidia_llm = create_llm(
        EngineModelPayload(
            id="mod_nv",
            provider=ModelProvider.NVIDIA,
            modelName="meta/llama-3.3-70b-instruct",
            apiKey="nvapi-secret-000",
        )
    )
    assert nvidia_llm.base_url == DEFAULT_BASE_URLS[ModelProvider.NVIDIA]

    compat_llm = create_llm(
        EngineModelPayload(
            id="mod_4",
            provider=ModelProvider.OPENAI_COMPATIBLE,
            modelName="local-mock",
            baseUrl="http://mock-llm:9000/v1",
            apiKey="sk-compat-secret",
        )
    )
    assert compat_llm.base_url == "http://mock-llm:9000/v1"

    gemini_llm = create_llm(
        EngineModelPayload(
            id="mod_5",
            provider=ModelProvider.GEMINI,
            modelName="gemini-2.5-flash",
            apiKey="gem-secret-key",
        )
    )
    assert gemini_llm.model == "gemini-2.5-flash"

    gemini_openai_proxy = create_llm(
        EngineModelPayload(
            id="mod_5_proxy",
            provider=ModelProvider.GEMINI,
            modelName="gemini-2.5-flash",
            baseUrl="https://relay.example.com/v1beta/openai",
            apiKey="gem-secret-key",
        )
    )
    assert gemini_openai_proxy.base_url == "https://relay.example.com/v1beta/openai"


def test_create_llm_rejects_invalid_config_and_redacts_secrets():
    sample_key = "sk-top-mock-999"
    with pytest.raises(LlmConfigError) as exc_info:
        create_llm(
            EngineModelPayload(
                id="mod_bad",
                provider=ModelProvider.OPENAI_COMPATIBLE,
                modelName="custom-model",
                baseUrl=None,
                apiKey=sample_key,
            )
        )
    assert sample_key not in str(exc_info.value)

    with pytest.raises(LlmConfigError) as bad_url_exc:
        create_llm(
            EngineModelPayload(
                id="mod_bad_url",
                provider=ModelProvider.OPENAI,
                modelName="gpt-4o",
                baseUrl="file:///etc/passwd",
                apiKey=sample_key,
            )
        )
    assert sample_key not in str(bad_url_exc.value)
    assert (
        redact_secret(f"Authorization failed for {sample_key}", sample_key)
        == "Authorization failed for [REDACTED]"
    )
