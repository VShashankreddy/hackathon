"""The voice pipeline as three independent steps: stt() → brain() → tts().

Each step is its own endpoint (/api/stt, /api/brain, /api/tts) so the frontend can
show the transcript, fill the form and play audio as soon as each step is done.
/api/assist/turn chains all three for backward compatibility.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from typing import Any

from app import readback, sensitive
from app.config import get_settings
from app.forms import cpgrams
from app.parse import brain as brain_llm
from app.parse import rule_parser
from app.parse.llm_mapper import ExtractError
from app.parse.screen import as_bool, normalize_type
from app.parse.screen import read as read_screen
from app.parse.validate import (
    apply,
    is_replica,
    missing_required,
    validate_actions,
    validate_page_actions,
)
from app.pipeline import looks_like_question
from app.sarvam import llm as sarvam_llm
from app.sarvam import stt as sarvam_stt
from app.sarvam import tts as sarvam_tts
from app.sarvam.client import SarvamError

log = logging.getLogger("talkfill.services")

LANG_CODES = set(brain_llm.LANG_NAMES)
TEMPLATE_LANGS = {"te-IN", "hi-IN", "en-IN"}
# Public intents returned by brain().
INTENTS = ("fill", "correct", "question", "clarify", "review", "readback", "help", "ack")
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


def is_sensitive(key: str, label: str = "", ftype: str = "") -> bool:
    """captcha / OTP / password / PIN / Aadhaar fields never enter or leave the brain.

    Word list and normalisation: app/sensitive.py (mirrored in extension/lib/sensitive.js).
    """
    if ftype in ("captcha", "password"):
        return True
    return sensitive.matches(key, label)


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
                "notes": str(f.get("notes") or "")[:300],
            }
        )
    return {
        "url": str(page.get("url") or "")[:300],
        "title": str(page.get("title") or "")[:300],
        "text": mask_text(str(page.get("text") or ""))[:MAX_TEXT],
        "fields": fields,
        # "cpgrams-replica" from the replica; anything else is a real page.
        "form": str(page.get("form") or "")[:40] or None,
    }


def clean_form_state(form_state: dict[str, Any] | None, page: dict[str, Any]) -> dict[str, str]:
    """Current values: explicit form_state wins, else the page's field values.

    Keys come from this page's fields. With no fields, keep the CPGRAMS allow-list.
    Captcha / OTP / password / Aadhaar never pass.
    """
    state = {f["key"]: f["value"] for f in page["fields"] if f["value"]}
    for k, v in (form_state or {}).items():
        if v is not None and str(v) != "":
            state[str(k)] = str(v)
    page_keys = {f["key"] for f in page["fields"]}
    allowed = page_keys if page_keys else set(cpgrams.FILLABLE_FIELD_IDS)
    return {k: v for k, v in state.items() if k in allowed and not is_sensitive(k)}


def _dom_fields(dom: dict[str, Any] | None) -> list[dict[str, Any]]:
    raw = (dom or {}).get("fields") or []
    if not isinstance(raw, list):
        return []
    return [f for f in raw if isinstance(f, dict) and str(f.get("key") or "").strip()]


def _overlay_field(base: dict[str, Any], seen: dict[str, Any] | None) -> dict[str, Any]:
    """DOM field, with vision's label/type/required/options/value/notes laid on top."""
    seen = seen or {}
    key = str(seen.get("key") or base.get("key") or "").strip()
    label = str(seen["label"]) if seen.get("label") else str(base.get("label") or key)
    if seen.get("type"):
        ftype = normalize_type(seen["type"])
    else:
        ftype = str(base.get("type") or "text")
    if "required" in seen:
        required = as_bool(seen["required"])
    else:
        required = bool(base.get("required"))
    seen_opts = seen.get("options") if isinstance(seen.get("options"), list) else None
    options = seen_opts if seen_opts else list(base.get("options") or [])
    if "value" in seen and seen.get("value") not in (None, ""):
        value = seen["value"]
    else:
        value = base.get("value")
    notes = str(seen["notes"]) if seen.get("notes") else str(base.get("notes") or "")
    out: dict[str, Any] = {
        "key": key,
        "label": label,
        "type": ftype,
        "required": required,
        "options": options,
        "value": value,
        "notes": notes,
    }
    fmt = seen.get("format", base.get("format"))
    if fmt:
        out["format"] = fmt
    return out


def _merge_screen(
    dom: dict[str, Any] | None,
    vision: dict[str, Any],
    url: str,
    title: str,
) -> dict[str, Any]:
    """DOM fields win as the key set. Vision text wins when it is non-empty."""
    dom = dom or {}
    dom_fields = _dom_fields(dom)
    vis_by_key: dict[str, dict[str, Any]] = {}
    for f in vision.get("fields") or []:
        if isinstance(f, dict) and str(f.get("key") or "").strip():
            vis_by_key[str(f["key"]).strip()] = f
    if dom_fields:
        fields = [_overlay_field(d, vis_by_key.get(str(d["key"]).strip())) for d in dom_fields]
    else:
        fields = [_overlay_field({}, f) for f in vis_by_key.values()]
    vtext = str(vision.get("text") or "").strip()
    dtext = dom.get("text")
    text = vtext if vtext else ("" if dtext is None else str(dtext))
    return {"url": url, "title": title, "text": text, "fields": fields}


async def screen_read(
    image: bytes,
    *,
    content_type: str,
    url: str = "",
    title: str = "",
    dom: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Screenshot + DOM inventory → page_context for /api/brain.

    Raises KeyMissing, SarvamError, or ExtractError. The image and the API key
    are not logged.
    """
    _require_key()
    t = time.perf_counter()
    parsed, notes = await read_screen(image, content_type, dom)
    page = clean_page(_merge_screen(dom, parsed, url, title))
    return {
        "page_context": page,
        "engine": "sarvam",
        "model": get_settings().sarvam_vision_model,
        "timings_ms": {"vision": _ms(t)},
        "notes": notes,
    }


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


_AGREE = re.compile(
    r"(haan+|han+|ha+|yes|yeah|yep|yup|ok(?:ay)?|theek|thik|sahi|correct|right|bilkul|"
    r"ji\b|sure|हाँ+|हां+|हा+|सही|ठीक|అవును|సరే|కరెక్ట్)",
    re.I,
)
_CORRECTION = re.compile(
    r"\b(nahi|nahin|not|wrong|galat|change|badlo)\b|नहीं|नही|కాదు|తప్పు",
    re.I,
)
# Words that agree, point at the previous value, or name the field without giving a new one.
_ACK_FILLER = re.compile(
    r"(haan+|han+|ha+|yes|yeah|yep|yup|ok(?:ay)?|theek|thik|sahi|hai|hain|correct|right|"
    r"bilkul|ji|sure|aapne|aap|jo|bola|boli|vah|woh|wo|wahi|yeh|ye|mera|meri|mere|"
    r"phone|fon|mobile|number|nambar|ka|ki|ke|"
    r"हाँ+|हां+|हा+|सही|ठीक|है|आपने|जो|बोला|वह|वही|यह|मेरा|मेरी|फ़ोन|फोन|नंबर|నంబర్|ఫోన్)",
    re.I,
)


def is_acknowledgement(text: str) -> bool:
    """True when the user is only agreeing with the last read-back.

    "हां सही है" and "yes, what you said is my phone number" confirm. A new
    number, email, or correction ("nahi") does not.
    """
    raw = (text or "").strip()
    if not raw or len(raw) > 240:
        return False
    if re.search(r"\d", raw) or "@" in raw:
        return False
    if _CORRECTION.search(raw) or not _AGREE.search(raw):
        return False
    leftover = _ACK_FILLER.sub(" ", raw)
    leftover = re.sub(r"[^\w]+", "", leftover, flags=re.UNICODE)
    return len(leftover) < 3


def _next_empty(
    page: dict[str, Any], state: dict[str, str], lang: str, labels: dict[str, str]
) -> tuple[str | None, list[str]]:
    """Next empty field label, and the keys still empty (required ones first)."""
    empties: list[dict[str, Any]] = []
    for f in page.get("fields") or []:
        key = str(f.get("key") or "")
        if not key or is_sensitive(key, str(f.get("label") or ""), str(f.get("type") or "")):
            continue
        if str(state.get(key) or "").strip():
            continue
        empties.append(f)
    required = [f for f in empties if f.get("required")]
    ordered = required or empties
    if not ordered:
        return None, []
    nxt = ordered[0]
    return readback._label(lang, str(nxt["key"]), labels), [str(f["key"]) for f in ordered]


def _page_labels(page: dict[str, Any]) -> dict[str, str]:
    labels = {}
    for f in page.get("fields") or []:
        key = str(f.get("key") or "")
        label = str(f.get("label") or "").strip()
        if key and label:
            labels[key] = label
    return labels


def _missing(page: dict[str, Any], after: dict[str, str]) -> list[str]:
    """Required fields still empty after this turn (CPGRAMS rules on the replica's ids)."""
    if is_replica(page):
        return missing_required(after)
    return [
        f["key"]
        for f in page["fields"]
        if f.get("required")
        and not is_sensitive(f["key"], str(f.get("label") or ""), str(f.get("type") or ""))
        and not str(after.get(f["key"], "")).strip()
    ]


def _spoken_values(intent: str, actions: list[dict[str, Any]], after: dict[str, str]) -> list[str]:
    """Values a template reply reads out. They must survive translation unchanged."""
    if intent in ("review", "readback"):
        vals = [str(v) for v in after.values() if str(v).strip()]
    else:
        vals = [str(a.get("value") or "") for a in actions if a.get("op") == "set"]
    return [v for v in vals if v.strip()]


# ------------------------------------------------------------------ any-language replies

LOCALIZE_TIMEOUT = 8.0

_LOCALIZE_SYSTEM = (
    "You translate one short spoken reply of a voice assistant that fills government forms. "
    "Translate the TEXT into {name}. Rules: copy every item listed in KEEP exactly as it is "
    "written there (same Latin letters and digits, do not transliterate or translate them); "
    "keep digits as digits; keep it short and natural for speech. Reply with only the "
    "translation: no quotes, no notes, no markdown."
)


def _value_survives(value: str, out: str) -> bool:
    """Latin words and the digit sequence of `value` must appear in the translation."""
    words = re.findall(r"[A-Za-z]+", value)
    digits = "".join(re.findall(r"\d", value))
    if not words and not digits:
        return value.strip() in out
    low = out.lower()
    if any(w.lower() not in low for w in words):
        return False
    return not digits or digits in "".join(re.findall(r"\d", out))


async def localize(text: str, lang: str, keep: list[str]) -> tuple[str, bool, list[str]]:
    """Template reply → the user's language. Returns (text, translated, notes).

    te/hi/en have hand-written templates and are returned unchanged. Any other
    language Sarvam detects is translated by the LLM; if a value in `keep` does
    not come through exactly, or there is no key / an error, the English text is
    kept so the reply never misstates what was filled.
    """
    if not text or lang in TEMPLATE_LANGS or lang not in LANG_CODES:
        return text, False, []
    name = brain_llm.LANG_NAMES[lang]
    if not get_settings().sarvam_key_set:
        return text, False, [f"localize: no Sarvam key, English used instead of {name}"]
    messages = [
        {"role": "system", "content": _LOCALIZE_SYSTEM.format(name=name)},
        {
            "role": "user",
            "content": f"KEEP: {json.dumps(keep, ensure_ascii=False)}\nTEXT: {text}",
        },
    ]
    try:
        out = await asyncio.wait_for(
            sarvam_llm.chat(messages, temperature=0.0), timeout=LOCALIZE_TIMEOUT
        )
    except (TimeoutError, SarvamError) as e:
        log.warning("localize to %s failed: %s", lang, e)
        return text, False, [f"localize: {e}; English used"]
    out = out.strip().strip('"').strip()
    if not out:
        return text, False, ["localize: empty translation; English used"]
    lost = [v for v in keep if not _value_survives(v, out)]
    if lost:
        return text, False, [f"localize: value changed ({len(lost)}); English used"]
    return out, True, []


# ------------------------------------------------------------------ fill-result read-back

FILL_FAIL_CODES = readback.FILL_FAILURES


async def readback_reply(
    *,
    language: str,
    intent: str,
    page_context: dict[str, Any] | None,
    form_state: dict[str, Any] | None,
    applied: list[dict[str, Any]],
    failed: list[dict[str, Any]],
    rejected: list[dict[str, Any]],
) -> dict[str, Any]:
    """Reply after the extension filled the page and something failed.

    Only `applied` is read back as filled. Each failure says the field could
    not be set. Missing fields come from the form state read AFTER the fill.
    Template only (plus translation outside te/hi/en); no key needed.
    """
    page = clean_page(page_context)
    state = clean_form_state(form_state, page)
    labels = _page_labels(page)
    lang = language if language in LANG_CODES else "en-IN"
    tlang = lang if lang in TEMPLATE_LANGS else "en-IN"
    meta = {f["key"]: f for f in page["fields"]}

    def safe(field: str) -> bool:
        f = meta.get(field, {})
        return not is_sensitive(field, str(f.get("label") or ""), str(f.get("type") or ""))

    actions = [
        {
            "field": str(a.get("field")),
            "op": "clear" if a.get("op") == "clear" else "set",
            "value": "" if a.get("op") == "clear" else str(a.get("value") or ""),
        }
        for a in applied
        if a.get("field") and safe(str(a.get("field")))
    ]
    problems = [
        {
            "field": str(r.get("field")),
            "value": str(r.get("value") or ""),
            "code": str(r.get("code") or ""),
            "reason": str(r.get("reason") or ""),
        }
        for r in rejected
        if r.get("field") and safe(str(r.get("field")))
    ]
    for f in failed:
        field = str(f.get("field") or "")
        if not field or not safe(field):
            continue
        code = str(f.get("code") or "")
        problems.append(
            {
                "field": field,
                "value": str(f.get("value") or ""),
                "code": code if code in FILL_FAIL_CODES else "not_applied",
                "reason": "",
            }
        )
    missing = _missing(page, state)
    use_intent = intent if intent in ("fill", "correct") else "fill"
    reply = readback.turn_text(tlang, use_intent, actions, problems, state, missing, labels)
    keep = [a["value"] for a in actions if a["op"] == "set" and a["value"].strip()]
    reply, translated, notes = await localize(reply, lang, keep)
    return {
        "reply_text": reply,
        "reply_source": "template+llm" if translated else "template",
        "language": lang,
        "missing_required": missing,
        "notes": notes,
    }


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
    labels = _page_labels(page)

    if text and is_acknowledgement(text):
        # The value is already on the form. Do not write it again. Ask for the
        # next empty field so the conversation moves on.
        nxt, missing_keys = _next_empty(page, state, lang, labels)
        ack_notes = ["user confirmed the previous fill"]
        ack_text, translated, n = await localize(readback.ack_reply(lang, nxt), lang, [])
        ack_notes.extend(n)
        return {
            "transcript": text,
            "intent": "ack",
            "actions": [],
            "rejected": [],
            "reply_text": ack_text,
            "reply_source": "template+llm" if translated else "template",
            "language": lang,
            "missing_required": missing_keys,
            "engine": "rules",
            "model": "confirmation",
            "timings_ms": {"llm": 0, "brain": _ms(t0)},
            "notes": ack_notes,
        }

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

    if is_acknowledgement(text):
        raw_intent, proposed = "ack", []

    if engine != "sarvam" and text and raw_intent != "ack":
        rp = rule_parser.parse(text, state)
        raw_intent, proposed = rp["intent"], rp["actions"]
        if raw_intent == "unknown" and looks_like_question(text):
            raw_intent = "question"

    # --- validate (the LLM is never trusted on format; sensitive fields never filled)
    if page["fields"]:
        res = validate_page_actions(proposed, state, page["fields"], replica=is_replica(page))
    else:
        allowed = set(cpgrams.FILLABLE_FIELD_IDS)
        proposed = [
            p
            for p in proposed
            if p.get("field") == "captcha"
            or (p.get("field") in allowed and not is_sensitive(str(p.get("field"))))
        ]
        res = validate_actions(proposed, state)
    after = apply(state, res.actions)
    missing = _missing(page, after)
    intent = _normalize_intent(raw_intent, res.actions, res.rejected, state)
    if intent == "ack":
        res.actions = []
        res.rejected = []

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
    else:
        # Form intents always use the template, so what is spoken matches the
        # validated actions. Outside te/hi/en it is built in English and
        # translated below.
        reply = readback.turn_text(tlang, intent, res.actions, res.rejected, after, missing, labels)

    if reply_source == "template":
        keep = _spoken_values(intent, res.actions, after)
        reply, translated, n = await localize(reply, lang, keep)
        notes.extend(n)
        if translated:
            reply_source = "template+llm"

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
