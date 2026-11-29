"""One voice/text turn: transcript → mapping → validation → read-back.

M2: mapping is always the rule parser. M3 adds Sarvam STT/LLM/TTS in front of
and behind this, falling back to the same steps on failure.
"""

from __future__ import annotations

import re
import time
from typing import Any

from app import readback
from app.forms import cpgrams
from app.parse import rule_parser
from app.parse.validate import apply, missing_required, validate_actions

LANGS = {"te-IN", "hi-IN", "en-IN"}


def clean_state(form_state: dict[str, Any] | None) -> dict[str, str]:
    st = form_state or {}
    return {k: str(v) for k, v in st.items() if k in cpgrams.FILLABLE_FIELD_IDS and v is not None}


def map_with_rules(transcript: str, state: dict[str, str]) -> dict[str, Any]:
    return rule_parser.parse(transcript, state)


def finish_turn(
    *,
    transcript: str,
    language: str,
    state: dict[str, str],
    mapping: dict[str, Any],
    engine: str,
    timings: dict[str, int],
    detected_language: str | None = None,
    notes: list[str] | None = None,
) -> dict[str, Any]:
    """Validate a mapping, compute read-back text. TTS is added by the caller."""
    lang = language if language in LANGS else "en-IN"
    intent = mapping.get("intent", "unknown")
    res = validate_actions(mapping.get("actions", []), state)
    after = apply(state, res.actions)
    missing = missing_required(after)
    if intent in ("fill", "correct", "unknown") and res.actions:
        intent = "correct" if any(state.get(a["field"]) for a in res.actions) else "fill"
    text = readback.turn_text(lang, intent, res.actions, res.rejected, after, missing)
    return {
        "transcript": transcript,
        "detected_language": detected_language or lang,
        "intent": intent,
        "actions": res.actions,
        "rejected": res.rejected,
        "readback_text": text,
        "readback_audio_b64": None,
        "missing_required": missing,
        "timings_ms": timings,
        "engine": engine,
        "notes": notes or [],
    }


_QUESTION = re.compile(
    r"\?|^\s*(what|why|how|which|when|where|who|can i|do i|kya|kaise|kyun|kaun|kab|kahan|"
    r"क्या|कैसे|क्यों|कौन|ఏమి|ఎందుకు|ఎలా|ఏది|ఎప్పుడు)\b",
    re.I,
)


def looks_like_question(text: str) -> bool:
    return bool(_QUESTION.search(text))


def text_turn(transcript: str, language: str, form_state: dict[str, Any] | None) -> dict[str, Any]:
    t0 = time.perf_counter()
    state = clean_state(form_state)
    mapping = map_with_rules(transcript, state)
    t1 = time.perf_counter()
    out = finish_turn(
        transcript=transcript,
        language=language,
        state=state,
        mapping=mapping,
        engine="demo-rules",
        timings={"stt": 0, "llm": 0, "rules": round((t1 - t0) * 1000), "tts": 0},
    )
    if out["intent"] == "unknown" and looks_like_question(transcript):
        # Demo Mode has no LLM to answer questions about the page.
        out["readback_text"] = readback.phrase(language, "need_key")
    out["timings_ms"]["total"] = round((time.perf_counter() - t0) * 1000)
    return out
