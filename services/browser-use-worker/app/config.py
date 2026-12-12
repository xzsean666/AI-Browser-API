from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    engine_id: str = "browser-use"
    version: str = "0.1.0"
    port: int = Field(default=8000, alias="BROWSER_USE_WORKER_PORT")
    internal_service_token: str = Field(default="", alias="INTERNAL_SERVICE_TOKEN")
    max_concurrency: int = Field(default=2, alias="BROWSER_USE_MAX_CONCURRENCY")
    default_timeout_ms: int = 120_000


@lru_cache
def get_settings() -> Settings:
    return Settings()
