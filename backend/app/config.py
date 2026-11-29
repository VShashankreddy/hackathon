"""Settings from environment. SARVAM_API_KEY is optional (Demo Mode without it).

One Sarvam key covers speech-to-text, the chat LLM and text-to-speech.
"""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

# Open-weight Token Factory models live on /v2; Sarvam's own chat models on /v1.
_V2_CHAT_PREFIXES = ("glm", "gemma", "deepseek", "kimi", "qwen")
# Values of SARVAM_LLM_REASONING_EFFORT that mean "thinking off".
_EFFORT_OFF = {"", "none", "null", "off", "false", "0"}


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=None, extra="ignore")

    # SecretStr so the key never shows up in repr()/logs.
    sarvam_api_key: SecretStr | None = Field(default=None)
    sarvam_stt_model: str = "saaras:v4"
    sarvam_stt_mode: str = "codemix"
    # Brain for /api/assist/turn: decides fill vs answer and maps values.
    sarvam_llm_model: str = "sarvam-105b"
    # "none" = thinking off (sent as reasoning_effort: null). low|medium|high turn it on.
    sarvam_llm_reasoning_effort: str = "none"
    # Override the chat route ("/v1/chat/completions" or "/v2/chat/completions").
    sarvam_llm_path: str = ""
    sarvam_llm_max_tokens: int = 1200
    # Reserved for later screen vision (not used yet).
    sarvam_vision_model: str = "gemma4"
    sarvam_tts_model: str = "bulbul:v4-flash"
    sarvam_tts_speaker: str = ""
    sarvam_tts_fallback_model: str = "bulbul:v3"
    sarvam_tts_fallback_speaker: str = "shubh"
    log_level: str = "info"

    @property
    def sarvam_key_set(self) -> bool:
        return bool(self.sarvam_api_key and self.sarvam_api_key.get_secret_value().strip())

    def sarvam_key(self) -> str:
        return self.sarvam_api_key.get_secret_value().strip() if self.sarvam_api_key else ""

    def chat_completions_path(self, model: str | None = None) -> str:
        """Pick the /v1 or /v2 chat route for the given (or default) LLM model."""
        if self.sarvam_llm_path and model is None:
            return self.sarvam_llm_path
        m = (model or self.sarvam_llm_model).lower()
        if any(m.startswith(p) for p in _V2_CHAT_PREFIXES):
            return "/v2/chat/completions"
        return "/v1/chat/completions"

    def reasoning_effort(self) -> str | None:
        """None means thinking off (sent as JSON null)."""
        e = self.sarvam_llm_reasoning_effort.strip().lower()
        return None if e in _EFFORT_OFF else e

    def public_models(self) -> dict[str, str]:
        return {
            "stt": self.sarvam_stt_model,
            "stt_mode": self.sarvam_stt_mode,
            "llm": self.sarvam_llm_model,
            "llm_reasoning": self.reasoning_effort() or "off",
            "vision": self.sarvam_vision_model,
            "tts": self.sarvam_tts_model,
            "tts_fallback": self.sarvam_tts_fallback_model,
        }


@lru_cache
def get_settings() -> Settings:
    return Settings()
