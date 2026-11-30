"""/api/assist/turn: backward-compatible one-shot turn = stt() → brain() → tts().

New clients should call /api/stt, /api/brain and /api/tts step by step (see
services.py). This wrapper keeps the original response shape.
"""

from __future__ import annotations

import time
from typing import Any

from app import readback, services
from app.sarvam.client import SarvamError

# Re-exported for older imports.
guess_language = services.guess_language
mask_text = services.mask_text


def _ms(t: float) -> int:
    return round((time.perf_counter() - t) * 1000)


async def assist_turn(
    *,
    audio: bytes | None,
    audio_filename: str = "speech.webm",
    audio_content_type: str = "audio/webm",
    transcript: str | None,
    language: str,
    page: dict[str, Any] | None,
    history: list[dict[str, str]] | None,
    speak: bool = True,
) -> dict[str, Any]:
    t0 = time.perf_counter()
    override = language if language in services.LANG_CODES else "auto"
    out: dict[str, Any] = {
        "transcript": transcript or "",
        "detected_language": None,
        "reply_language": override if override != "auto" else "en-IN",
        "intent": "clarify",
        "actions": [],
        "rejected": [],
        "missing_required": [],
        "reply_text": "",
        "reply_source": "template",
        "reply_audio_b64": None,
        "tts_model": None,
        "timings_ms": {"stt": 0, "llm": 0, "tts": 0, "total": 0},
        "engine": "sarvam",
        "error": None,
        "notes": [],
    }

    # 1) STT
    text = (transcript or "").strip()
    language_for_brain = override
    if audio:
        page_c = services.clean_page(page)
        state = services.clean_form_state(None, page_c).get("state")
        try:
            heard = await services.stt(
                audio,
                filename=audio_filename,
                content_type=audio_content_type,
                language=override,
                state=state,
            )
        except SarvamError as e:
            out["error"] = str(e)
            out["reply_text"] = readback.phrase(out["reply_language"], "stt_failed")
            out["timings_ms"]["total"] = _ms(t0)
            return out
        text = heard["transcript"]
        out["timings_ms"]["stt"] = heard["timings_ms"]["stt"]
        if heard["language"] != "unknown":
            out["detected_language"] = heard["language"]
            if override == "auto":
                language_for_brain = heard["language"]
    out["transcript"] = text

    # 2) Brain
    b = await services.brain(
        transcript=text,
        language=language_for_brain,
        page_context=page,
        history=history or [],
    )
    out.update(
        reply_language=b["language"],
        intent=b["intent"],
        actions=b["actions"],
        rejected=b["rejected"],
        missing_required=b["missing_required"],
        reply_text=b["reply_text"],
        reply_source=b["reply_source"],
        engine=b["engine"],
    )
    out["notes"].extend(b["notes"])
    out["timings_ms"]["llm"] = b["timings_ms"]["llm"]

    # 3) TTS
    if speak and out["reply_text"]:
        t = time.perf_counter()
        try:
            spoken = await services.tts(out["reply_text"], out["reply_language"])
            out["reply_audio_b64"] = spoken["audio_b64"]
            out["tts_model"] = spoken["model"]
        except SarvamError as e:
            out["notes"].append(f"{e} — browser voice used")
        out["timings_ms"]["tts"] = _ms(t)

    out["timings_ms"]["total"] = _ms(t0)
    return out
