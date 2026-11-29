"""Settings from environment. SARVAM_API_KEY is optional (Demo Mode without it)."""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

# Open-weight Token Factory models live on /v2; legacy conversations on /v1.
_V2_CHAT_PREFIXES = ("glm", "gemma", "deepseek", "kimi", "qwen", "sarvam-105b")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore")

    # SecretStr so the key never shows up in repr()/logs.
    sarvam_api_key: SecretStr | None = Field(default=None)
    sarvam_stt_model: str = "saaras:v4"
    sarvam_stt_mode: str = "codemix"
    # Primary form-mapping LLM (Token Factory). Prefer glm5.3-flash over 105b.
    sarvam_llm_model: str = "glm5.3-flash"
    # glm5.3-flash always reasons; default API effort is "high". Use "low" to save credits.
    sarvam_llm_reasoning_effort: str = "low"
    # Screen/portal vision (image input on /v2). Not required for Demo Mode.
    sarvam_vision_model: str = "gemma4"
    sarvam_tts_model: str = "bulbul:v4-flash"
    sarvam_tts_speaker: str = ""
    sarvam_tts_fallback_model: str = "bulbul:v3"
    sarvam_tts_fallback_speaker: str = "shubh"
    log_level: str = "info"

    @property
    def sarvam_key_set(self) -> bool:
        return bool(self.sarvam_api_key and self.sarvam_api_key.get_secret_value().strip())

    def chat_completions_path(self, model: str | None = None) -> str:
        """Pick /v1 vs /v2 chat route for the given (or default) LLM model."""
        m = (model or self.sarvam_llm_model).lower()
        if m == "sarvam-105b-conversations":
            return "/v1/chat/completions"
        if any(m.startswith(p) for p in _V2_CHAT_PREFIXES):
            return "/v2/chat/completions"
        return "/v2/chat/completions"

    def public_models(self) -> dict[str, str]:
        return {
            "stt": self.sarvam_stt_model,
            "stt_mode": self.sarvam_stt_mode,
            "llm": self.sarvam_llm_model,
            "vision": self.sarvam_vision_model,
            "tts": self.sarvam_tts_model,
            "tts_fallback": self.sarvam_tts_fallback_model,
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()
