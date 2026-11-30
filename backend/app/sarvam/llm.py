"""Chat LLM: POST /v1|/v2 chat/completions (OpenAI-compatible shape)."""

from __future__ import annotations

from typing import Any

from app.config import get_settings
from app.sarvam.client import SarvamError, post

LLM_TIMEOUT = 20.0


async def chat(messages: list[dict[str, str]], *, temperature: float = 0.1) -> str:
    """Return the assistant message content (string). Thinking off by default."""
    s = get_settings()
    body: dict[str, Any] = {
        "model": s.sarvam_llm_model,
        "messages": messages,
        "temperature": temperature,
        "max_tokens": s.sarvam_llm_max_tokens,
        "n": 1,
        # null = thinking off; reasoning tokens would otherwise eat max_tokens.
        "reasoning_effort": s.reasoning_effort(),
    }
    j = await post("LLM", s.chat_completions_path(), timeout=LLM_TIMEOUT, json=body)
    try:
        choice = j["choices"][0]
        content = choice["message"].get("content")
    except (KeyError, IndexError, TypeError):
        raise SarvamError("LLM", "unexpected response shape", 200) from None
    if not content:
        reason = choice.get("finish_reason")
        raise SarvamError("LLM", f"empty content (finish_reason={reason})", 200)
    return str(content)
