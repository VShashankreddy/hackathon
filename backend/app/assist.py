"""/api/assist/turn: one Sarvam-powered turn.

audio or typed text → (STT) → brain LLM (fallback: rule parser) → validate →
reply (templates for form actions, LLM text for answers/clarify) → TTS.
Every Sarvam step degrades instead of failing the turn.
"""

from __future__ import annotations

import logging
import re
import time
from typing import Any

from app import readback
from app.forms import cpgrams
from app.parse import brain, rule_parser
from app.parse.llm_mapper import ExtractError
from app.parse.validate import apply, missing_required, validate_actions
from app.sarvam import stt, tts
from app.sarvam.client import SarvamError

log = logging.getLogger("talkfill.assist")

TEMPLATE_LANGS = {"te-IN", "hi-IN", "en-IN"}
FORM_INTENTS = {"fill", "correct", "review", "readback", "clear", "help"}
MAX_TEXT = 8000

# ------------------------------------------------------------------ page context

_AADHAAR = re.compile(r"(?<!\d)\d{4}[ -]?\d{4}[ -]?\d{4}(?!\d)")
_MOBILE = re.compile(r"(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)")
_SENSITIVE_FIELD = re.compile(r"captcha|security code|password|otp|aadhaar|aadhar|pin\b", re.I)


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
        key = str(f["key"])
        label = str(f.get("label") or key)
        if f.get("type") in ("captcha", "password") or key == "captcha":
            continue
        # "Pincode" contains "pin": don't treat it as a PIN/password field.
        if _SENSITIVE_FIELD.search(label) and "pincode" not in label.lower().replace(" ", ""):
            continue
        fields.append(
            {
                "key": key,
                "label": label,
                "type": str(f.get("type") or "text"),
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


def form_state_from_page(page: dict[str, Any]) -> dict[str, str]:
    return {
        f["key"]: f["value"]
        for f in page["fields"]
        if f["key"] in cpgrams.FILLABLE_FIELD_IDS and f["value"]
    }


# ------------------------------------------------------------------ language

_HINDI_LATIN = re.compile(
    r"\b(mera|meri|mere|naam|hai|hain|nahi|nahin|kya|kaise|kyun|aur|ka|ki|ke|karo|kijiye|"
    r"batao|chahiye|mujhe|aap|hum|yeh|woh)\b",
    re.I,
)


def guess_language(text: str) -> str:
    """Language of typed text: script first, then common Hinglish words."""
    if re.search(r"[ఀ-౿]", text):
        return "te-IN"
    if re.search(r"[ऀ-ॿ]", text):
        return "hi-IN"
    for code, rng in (
        ("ta-IN", r"[஀-௿]"),
        ("kn-IN", r"[ಀ-೿]"),
        ("ml-IN", r"[ഀ-ൿ]"),
        ("bn-IN", r"[ঀ-৿]"),
        ("gu-IN", r"[઀-૿]"),
        ("pa-IN", r"[਀-੿]"),
        ("od-IN", r"[଀-୿]"),
    ):
        if re.search(rng, text):
            return code
    if len(_HINDI_LATIN.findall(text)) >= 2:
        return "hi-IN"
    return "en-IN"


def pick_reply_language(override: str, detected: str | None, transcript: str) -> str:
    if override and override != "auto":
        return override
    if detected and detected != "unknown":
        return detected
    return guess_language(transcript)


# ------------------------------------------------------------------ pipeline


def _ms(t: float) -> int:
    return round((time.perf_counter() - t) * 1000)


def _base(transcript: str, lang: str) -> dict[str, Any]:
    return {
        "transcript": transcript,
        "detected_language": None,
        "reply_language": lang,
        "intent": "unknown",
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
    page_c = clean_page(page)
    state = form_state_from_page(page_c)
    override = language if language in brain.LANG_NAMES else "auto"
    out = _base(transcript or "", override if override != "auto" else "en-IN")

    # 1) Speech-to-text (only when audio was sent)
    detected: str | None = None
    text = (transcript or "").strip()
    if audio:
        t = time.perf_counter()
        try:
            res = await stt.transcribe(
                audio,
                filename=audio_filename,
                content_type=audio_content_type,
                language=override if override != "auto" else "unknown",
                keyterms=cpgrams.stt_keyterms(state.get("state")),
            )
            text = str(res["transcript"])
            detected = res["language_code"]  # type: ignore[assignment]
        except SarvamError as e:
            out["timings_ms"]["stt"] = _ms(t)
            out["error"] = str(e)
            lang = override if override != "auto" else "en-IN"
            out["reply_language"] = lang
            out["reply_text"] = readback.phrase(lang, "stt_failed")
            out["timings_ms"]["total"] = _ms(t0)
            return out
        out["timings_ms"]["stt"] = _ms(t)
    out["transcript"] = text
    out["detected_language"] = detected
    lang = pick_reply_language(override, detected, text)
    out["reply_language"] = lang

    if not text:
        out["reply_text"] = readback.phrase(lang, "nothing")
        await _speak(out, speak)
        out["timings_ms"]["total"] = _ms(t0)
        return out

    # 2) Brain (fallback: rule parser)
    t = time.perf_counter()
    llm_reply: str | None = None
    try:
        mapping, notes = await brain.decide(text, lang, page_c, history or [])
        out["notes"].extend(notes)
        intent = mapping.intent
        proposed = [
            {"field": a.field, "op": a.op, "value": None if a.value is None else str(a.value)}
            for a in mapping.actions
        ]
        llm_reply = (mapping.reply or "").strip() or None
    except (SarvamError, ExtractError) as e:
        log.warning("brain failed, using rule parser: %s", e)
        out["engine"] = "sarvam-fallback-rules"
        out["notes"].append(f"{e} — used rule parser")
        rp = rule_parser.parse(text, state)
        intent, proposed = rp["intent"], rp["actions"]
    out["timings_ms"]["llm"] = _ms(t)

    # 3) Validate (the LLM is never trusted on format)
    allowed = {f["key"] for f in page_c["fields"]} or set(cpgrams.FILLABLE_FIELD_IDS)
    proposed = [p for p in proposed if p["field"] in allowed or p["field"] == "captcha"]
    res = validate_actions(proposed, state)
    after = apply(state, res.actions)
    missing = missing_required(after)
    if intent in ("fill", "correct", "unknown") and res.actions:
        intent = "correct" if any(state.get(a["field"]) for a in res.actions) else "fill"
    out.update(intent=intent, actions=res.actions, rejected=res.rejected, missing_required=missing)

    # 4) Reply text
    if intent in ("answer", "clarify"):
        out["reply_text"] = llm_reply or readback.phrase(lang, "cant_answer")
        out["reply_source"] = "llm" if llm_reply else "template"
    elif lang in TEMPLATE_LANGS or not llm_reply:
        tlang = lang if lang in TEMPLATE_LANGS else "en-IN"
        out["reply_text"] = readback.turn_text(
            tlang, intent, res.actions, res.rejected, after, missing
        )
    else:
        # Languages without templates: the LLM's own reply (values were validated above).
        out["reply_text"] = llm_reply
        out["reply_source"] = "llm"

    # 5) Text-to-speech
    await _speak(out, speak)
    out["timings_ms"]["total"] = _ms(t0)
    return out


async def _speak(out: dict[str, Any], speak: bool) -> None:
    if not speak or not out["reply_text"]:
        return
    t = time.perf_counter()
    try:
        audio = await tts.synthesize(out["reply_text"], out["reply_language"])
        out["reply_audio_b64"] = audio["audio_b64"]
        out["tts_model"] = audio["model"]
    except SarvamError as e:
        out["notes"].append(f"{e} — browser voice used")
    out["timings_ms"]["tts"] = _ms(t)
