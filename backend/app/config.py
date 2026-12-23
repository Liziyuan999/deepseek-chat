"""应用配置：所有环境相关的参数都从环境变量或 .env 文件读取。"""

from functools import lru_cache
from pathlib import Path

from pydantic import Field, ValidationError
from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(BASE_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    secret_key: str = Field(min_length=16)
    deepseek_api_key: str = ""
    deepseek_base_url: str = "https://api.deepseek.com"
    database_url: str = (
        "mysql+aiomysql://deepseek:deepseek123@localhost:3306/deepseek_chat?charset=utf8mb4"
    )
    access_token_expire_days: int = Field(default=7, ge=1, le=365)
    algorithm: str = "HS256"
    chat_timeout_seconds: float = Field(default=600.0, gt=0)


@lru_cache
def get_settings() -> Settings:
    """读取并缓存配置。缺少必填项（如 SECRET_KEY）时抛出异常，应用拒绝启动。"""
    return Settings()


def clear_settings_cache() -> None:
    get_settings.cache_clear()


__all__ = ["Settings", "get_settings", "clear_settings_cache", "ValidationError", "BASE_DIR"]
