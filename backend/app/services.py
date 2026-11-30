"""The voice pipeline as three independent steps: stt() → brain() → tts().

Each step is its own endpoint (/api/stt, /api/brain, /api/tts) so the frontend can
show the transcript, fill the form and play audio as soon as each step is done.
/api/assist/turn chains all three for backward compatibility.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Any

from app import readback
from app.config import get_settings
from app.forms import cpgrams
from app.parse import brain as brain_llm
from app.parse import rule_parser
from app.parse.llm_mapper import ExtractError
from app.parse.validate import apply, missing_required, validate_actions
from app.pipeline import looks_like_question
from app.sarvam import stt as sarvam_stt
from app.sarvam import tts as sarvam_tts
from app.sarvam.client import SarvamError

log = logging.getLogger("talkfill.services")

LANG_CODES = set(brain_llm.LANG_NAMES)
TEMPLATE_LANGS = {"te-IN", "hi-IN", "en-IN"}
# Public intents returned by brain().
INTENTS = ("fill", "correct", "question", "clarify", "review", "readback", "help")
MAX_TEXT = 8000


class KeyMissing(Exception):
    """SARVAM_API_KEY is not set (Demo Mode)."""


def _ms(t: float) -> int:
    return round((time.perf_counter() - t) * 1000)


def _require_key() -> None:
    if not get_settings().sarvam_key_set:
        raise KeyMissing


# ------------------------------------------------------------------ privacy / page context

_AADHAAR = re.compile(r"(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)")
_MOBILE = re.compile(r"(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)")
_SENSITIVE = re.compile(r"captcha|security code|password|otp|aadhaar|aadhar|\bpin\b", re.I)


def is_sensitive(key: str, label: str = "", ftype: str = "") -> bool:
    """captcha / OTP / password / Aadhaar fields never enter or leave the brain."""
    if ftype in ("captcha", "password"):
        return True
    return bool(_SENSITIVE.search(key) or _SENSITIVE.search(label))


def mask_text(text: str) -> str:
    """Mask Aadhaar-like and mobile-like numbers in visible page text."""
    text = _AADHAAR.sub("[number hidden]", text)
    return _MOBILE.sub("[number hidden]", text)


def clean_page(page: dict[str, Any] | None) -> dict[str, Any]:
    """Keep only what the brain needs; drop sensitive fields; mask page text."""
    page = page or {}
    fields = []
    for f in page.get("fields") or []:
        if not isinstance(f, dict) or not f.get("key"):
            continue
        key, label = str(f["key"]), str(f.get("label") or f["key"])
        ftype = str(f.get("type") or "text")
        if is_sensitive(key, label, ftype):
            continue
        fields.append(
            {
                "key": key,
                "label": label,
                "type": ftype,
                "required": bool(f.get("required")),
                "format": f.get("format"),
                "options": [str(o) for o in (f.get("options") or [])][:200],
                "value": "" if f.get("value") is None else str(f.get("value")),
            }
        )
    return {
        "url": str(page.get("url") or "")[:300],
        "title": str(page.get("title") or "")[:300],
        "text": mask_text(str(page.get("text") or ""))[:MAX_TEXT],
        "fields": fields,
    }


def clean_form_state(form_state: dict[str, Any] | None, page: dict[str, Any]) -> dict[str, str]:
    """Current values: explicit form_state wins, else the page's field values.

    Only fields TalkFill may fill are kept (no captcha / OTP / password).
    """
    state = {f["key"]: f["value"] for f in page["fields"] if f["value"]}
    for k, v in (form_state or {}).items():
        if v is not None and str(v) != "":
            state[str(k)] = str(v)
    return {k: v for k, v in state.items() if k in cpgrams.FILLABLE_FIELD_IDS}


# ------------------------------------------------------------------ language

_HINDI_LATIN = re.compile(
    r"\b(mera|meri|mere|naam|hai|hain|nahi|nahin|kya|kaise|kyun|aur|ka|ki|ke|karo|kijiye|"
    r"batao|chahiye|mujhe|aap|hum|yeh|woh|sakte|wali)\b",
    re.I,
)
_SCRIPTS = (
    ("te-IN", r"[ఀ-౿]"),
    ("hi-IN", r"[ऀ-ॿ]"),
    ("ta-IN", r"[஀-௿]"),
    ("kn-IN", r"[ಀ-೿]"),
    ("ml-IN", r"[ഀ-ൿ]"),
    ("bn-IN", r"[ঀ-৿]"),
    ("gu-IN", r"[઀-૿]"),
    ("pa-IN", r"[਀-੿]"),
    ("od-IN", r"[଀-୿]"),
)


def guess_language(text: str) -> str:
    """Language of typed text: script first, then common Hinglish words."""
    for code, rng in _SCRIPTS:
        if re.search(rng, text):
            return code
    if len(_HINDI_LATIN.findall(text)) >= 2:
        return "hi-IN"
    return "en-IN"


def resolve_language(language: str | None, transcript: str) -> str:
    """An explicit code wins; "auto"/unknown → guess from the text."""
    if language in LANG_CODES:
        return language  # type: ignore[return-value]
    return guess_language(transcript)


# ------------------------------------------------------------------ 1) speech-to-text


async def stt(
    audio: bytes,
    *,
    filename: str = "speech.webm",
    content_type: str = "audio/webm",
    language: str = "auto",
    state: str | None = None,
) -> dict[str, Any]:
    """Sarvam saaras:v4. Returns {transcript, language, language_probability, timings_ms}.

    Raises KeyMissing (no key) or SarvamError (Sarvam failed).
    """
    _require_key()
    hint = language if language in LANG_CODES else "unknown"
    t = time.perf_counter()
    res = await sarvam_stt.transcribe(
        audio,
        filename=filename,
        content_type=content_type,
        language=hint,
        keyterms=cpgrams.stt_keyterms(state),
    )
    detected = res.get("language_code")
    return {
        "transcript": res["transcript"],
        "language": hint if hint != "unknown" else (detected or "unknown"),
        "language_probability": res.get("language_probability"),
        "model": get_settings().sarvam_stt_model,
        "timings_ms": {"stt": _ms(t)},
    }


# ------------------------------------------------------------------ 2) brain


def _normalize_intent(
    raw: str, actions: list[dict[str, Any]], rejected: list[dict[str, Any]], state: dict[str, str]
) -> str:
    """Map internal intents onto the public set in INTENTS."""
    if raw == "answer":
        return "question"
    if raw in ("fill", "correct", "clear", "unknown"):
        if actions:
            changed = any(state.get(a["field"]) or a["op"] == "clear" for a in actions)
            return "correct" if changed else "fill"
        if rejected:  # e.g. "pincode 50600": read back why it was rejected
            return "correct" if raw == "correct" else "fill"
        return "clarify"
    return raw if raw in INTENTS else "clarify"


async def brain(
    *,
    transcript: str,
    language: str = "auto",
    page_context: dict[str, Any] | None = None,
    form_state: dict[str, Any] | None = None,
    history: list[dict[str, str]] | None = None,
) -> dict[str, Any]:
    """One LLM call → intent + content. No key, LLM error or bad JSON twice → rule parser.

    Returns {intent, actions, rejected, reply_text, reply_source, language,
    missing_required, engine, model, timings_ms, notes}.
    """
    t0 = time.perf_counter()
    settings = get_settings()
    page = clean_page(page_context)
    state = clean_form_state(form_state, page)
    for f in page["fields"]:  # the prompt must show what is actually filled now
        if f["key"] in state:
            f["value"] = state[f["key"]]
    text = (transcript or "").strip()
    lang = resolve_language(language, text)
    notes: list[str] = []

    # --- decide
    llm_reply: str | None = None
    raw_intent = "unknown"
    proposed: list[dict[str, Any]] = []
    engine, model = "rules", "rule_parser"
    llm_ms = 0
    if not text:
        raw_intent = "unknown"
    elif settings.sarvam_key_set:
        t = time.perf_counter()
        try:
            mapping, n = await brain_llm.decide(text, lang, page, history or [])
            notes.extend(n)
            raw_intent = mapping.intent
            proposed = [
                {
                    "field": a.field,
                    "op": a.op,
                    "value": None if a.value is None else str(a.value),
                }
                for a in mapping.actions
            ]
            llm_reply = (mapping.reply or "").strip() or None
            engine, model = "sarvam", settings.sarvam_llm_model
        except (SarvamError, ExtractError) as e:
            log.warning("brain LLM failed, using rule parser: %s", e)
            notes.append(f"{e} — used rule parser")
            engine = "sarvam-fallback-rules"
        llm_ms = _ms(t)
    else:
        engine = "demo-rules"

    if engine != "sarvam" and text:
        rp = rule_parser.parse(text, state)
        raw_intent, proposed = rp["intent"], rp["actions"]
        if raw_intent == "unknown" and looks_like_question(text):
            raw_intent = "question"

    # --- validate (the LLM is never trusted on format; sensitive fields never filled)
    allowed = {f["key"] for f in page["fields"]} or set(cpgrams.FILLABLE_FIELD_IDS)
    proposed = [
        p
        for p in proposed
        if p.get("field") == "captcha"
        or (p.get("field") in allowed and not is_sensitive(str(p.get("field"))))
    ]
    res = validate_actions(proposed, state)
    after = apply(state, res.actions)
    missing = missing_required(after)
    intent = _normalize_intent(raw_intent, res.actions, res.rejected, state)

    # --- reply text: templates for form intents, LLM only for question / clarify
    reply_source = "template"
    tlang = lang if lang in TEMPLATE_LANGS else "en-IN"
    if intent == "question":
        if engine == "sarvam":
            reply = llm_reply or readback.phrase(lang, "cant_answer")
            reply_source = "llm" if llm_reply else "template"
        else:
            reply = readback.phrase(lang, "need_key")  # rule parser can't answer
    elif intent == "clarify" and engine == "sarvam" and llm_reply:
        reply, reply_source = llm_reply, "llm"
    elif intent == "clarify":
        reply = readback.phrase(lang, "nothing")
    elif lang in TEMPLATE_LANGS or not llm_reply:
        reply = readback.turn_text(tlang, intent, res.actions, res.rejected, after, missing)
    else:
        # Languages without templates: the LLM's reply (values were validated above).
        reply, reply_source = llm_reply, "llm"

    return {
        "transcript": text,
        "intent": intent,
        "actions": res.actions,
        "rejected": res.rejected,
        "reply_text": reply,
        "reply_source": reply_source,
        "language": lang,
        "missing_required": missing,
        "engine": engine,
        "model": model,
        "timings_ms": {"llm": llm_ms, "brain": _ms(t0)},
        "notes": notes,
    }


# ------------------------------------------------------------------ 3) text-to-speech


async def tts(text: str, language: str) -> dict[str, Any]:
    """bulbul:v4-flash → bulbul:v3. Returns {audio_b64, model, language, timings_ms}.

    Raises KeyMissing (no key) or SarvamError (both models failed).
    """
    _require_key()
    t = time.perf_counter()
    out = await sarvam_tts.synthesize(text, language)
    return {
        "audio_b64": out["audio_b64"],
        "model": out["model"],
        "language": sarvam_tts.tts_language(language),
        "timings_ms": {"tts": _ms(t)},
    }
