"""Text-to-speech: POST /text-to-speech (JSON), bulbul. Falls back to v3 once."""

from __future__ import annotations

import logging

from app.config import get_settings
from app.sarvam.client import SarvamError, post

TTS_TIMEOUT = 15.0
MAX_CHARS = 2500
log = logging.getLogger("talkfill.sarvam")

# Languages Bulbul can speak. Anything else is read in English.
TTS_LANGS = {
    "hi-IN",
    "bn-IN",
    "ta-IN",
    "te-IN",
    "kn-IN",
    "ml-IN",
    "mr-IN",
    "gu-IN",
    "pa-IN",
    "od-IN",
    "en-IN",
}


def tts_language(lang: str | None) -> str:
    return lang if lang in TTS_LANGS else "en-IN"


async def synthesize(text: str, language: str) -> dict[str, str]:
    """Return {"audio_b64", "model"}; WAV. Tries the primary model, then the fallback."""
    s = get_settings()
    text = text.strip()[:MAX_CHARS]
    if not text:
        raise SarvamError("TTS", "empty text")
    attempts = [(s.sarvam_tts_model, s.sarvam_tts_speaker)]
    if s.sarvam_tts_fallback_model:
        attempts.append((s.sarvam_tts_fallback_model, s.sarvam_tts_fallback_speaker))
    last: SarvamError | None = None
    for model, speaker in attempts:
        body = {
            "text": text,
            "language_code": tts_language(language),
            "model": model,
            "pace": 0.95,
        }
        if speaker:
            body["speaker"] = speaker
        try:
            j = await post("TTS", "/text-to-speech", timeout=TTS_TIMEOUT, json=body)
        except SarvamError as e:
            log.warning(
                "TTS %s failed, %s",
                model,
                "trying fallback" if model != attempts[-1][0] else "no more fallbacks",
            )
            last = e
            continue
        audios = j.get("audios") or []
        if audios:
            return {"audio_b64": str(audios[0]), "model": model}
        last = SarvamError("TTS", f"{model} returned no audio", 200)
    assert last is not None
    raise last
