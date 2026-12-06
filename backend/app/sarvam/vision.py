"""Screen vision: Gemma 4 chat completions with a base64 image.

Gemma reasons only when `reasoning_effort` is present, so this body omits that
key. Remote image URLs are not accepted — the caller passes a data URI.
"""

from __future__ import annotations

from typing import Any

from app.config import get_settings
from app.sarvam.client import SarvamError, post

VISION_TIMEOUT = 30.0


async def complete(messages: list[dict[str, Any]]) -> str:
    """POST the vision model and return the assistant text.

    The first user message content is a list of a text part and an
    `image_url` part whose url is `data:image/...;base64,...`.
    """
    s = get_settings()
    body: dict[str, Any] = {
        "model": s.sarvam_vision_model,
        "messages": messages,
        "temperature": 0.1,
        "max_tokens": 2000,
        "n": 1,
    }
    j = await post(
        "vision",
        s.chat_completions_path(s.sarvam_vision_model),
        timeout=VISION_TIMEOUT,
        json=body,
    )
    try:
        choice = j["choices"][0]
        content = choice["message"].get("content")
    except (AttributeError, KeyError, IndexError, TypeError):
        raise SarvamError("vision", "unexpected response shape", 200) from None
    if not content:
        reason = choice.get("finish_reason")
        raise SarvamError("vision", f"empty content (finish_reason={reason})", 200)
    return str(content)
