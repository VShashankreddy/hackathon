"""Speech-to-text: POST /speech-to-text (multipart), saaras:v4. Max 30 s audio."""

from __future__ import annotations

import json

from app.config import get_settings
from app.sarvam.client import SarvamError, post

STT_TIMEOUT = 20.0


async def transcribe(
    audio: bytes,
    *,
    filename: str = "speech.webm",
    content_type: str = "audio/webm",
    language: str = "unknown",
    keyterms: list[str] | None = None,
) -> dict[str, object]:
    """Return {"transcript", "language_code", "language_probability"}.

    language: a BCP-47 code (te-IN, hi-IN, ...) or "unknown" for auto-detect.
    """
    s = get_settings()
    data = {
        "model": s.sarvam_stt_model,
        "mode": s.sarvam_stt_mode,
        "language_code": language or "unknown",
    }
    if keyterms:
        data["keyterms"] = json.dumps(keyterms[:50], ensure_ascii=False)
    # Sarvam rejects MIME parameters ("audio/webm;codecs=opus" → 400); send the bare type.
    bare_type = (content_type or "application/octet-stream").split(";", 1)[0].strip().lower()
    j = await post(
        "STT",
        "/speech-to-text",
        timeout=STT_TIMEOUT,
        files={"file": (filename, audio, bare_type)},
        data=data,
    )
    transcript = str(j.get("transcript") or "").strip()
    if "transcript" not in j:
        raise SarvamError("STT", "response had no transcript", 200)
    return {
        "transcript": transcript,
        "language_code": j.get("language_code") or None,
        "language_probability": j.get("language_probability"),
    }
