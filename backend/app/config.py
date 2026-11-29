"""Settings from environment. SARVAM_API_KEY is optional (Demo Mode without it)."""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore")

    # SecretStr so the key never shows up in repr()/logs.
    sarvam_api_key: SecretStr | None = Field(default=None)
    sarvam_stt_model: str = "saaras:v4"
    sarvam_stt_mode: str = "codemix"
    sarvam_llm_model: str = "sarvam-105b-conversations"
    sarvam_tts_model: str = "bulbul:v4-flash"
    sarvam_tts_speaker: str = ""
    sarvam_tts_fallback_model: str = "bulbul:v3"
    sarvam_tts_fallback_speaker: str = "shubh"
    log_level: str = "info"

    @property
    def sarvam_key_set(self) -> bool:
        return bool(self.sarvam_api_key and self.sarvam_api_key.get_secret_value().strip())

    def public_models(self) -> dict[str, str]:
        return {
            "stt": self.sarvam_stt_model,
            "stt_mode": self.sarvam_stt_mode,
            "llm": self.sarvam_llm_model,
            "tts": self.sarvam_tts_model,
            "tts_fallback": self.sarvam_tts_fallback_model,
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()
