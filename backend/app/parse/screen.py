"""Turn a screenshot plus a DOM inventory into a page JSON object.

The model must reply with only `{"text", "fields"}`. Invalid JSON is retried
once with the parser error, same as the brain.
"""

from __future__ import annotations

import base64
import json
import logging
from typing import Any

from app.parse.llm_mapper import ExtractError, extract_json
from app.sarvam import vision

log = logging.getLogger("talkfill.screen")

_TYPES = {"text", "textarea", "select", "radio", "checkbox", "email", "number"}
_KEEP_TYPES = _TYPES | {"password", "captcha"}

SCREEN_PROMPT = """You read one government web page for TalkFill.
You can see a screenshot and a DOM inventory.

Reply with ONLY one JSON object, no prose and no markdown:
{"text": "...", "fields": [
  {"key": "", "label": "", "type": "text", "required": false,
   "options": [], "value": "", "notes": ""}
]}

Rules:
- "text" is the visible instructions, help, FAQ, headings, and error messages
  a citizen would use to answer a question. Quote the page. Do not invent
  fees, documents, deadlines, or links. Do not transcribe a captcha or
  security code. If nothing informative is visible, use "".
- If the DOM inventory has fields, use those keys exactly. You may correct
  label, type, required, options, value, and notes from what you see.
  Drop keys that are clearly captcha, password, OTP, or Aadhaar.
  Do not add keys that are not in the DOM inventory.
- If the DOM inventory is empty, invent short stable keys from the visible
  labels (lowercase, underscores) for real inputs only. Still exclude
  captcha, password, OTP, and Aadhaar.
- "notes" is a short hint (example format, "loads after state"). Use "" if none.
- type is one of text, textarea, select, radio, checkbox, email, number.
"""


def as_bool(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "y"}
    return bool(value)


def normalize_type(value: Any) -> str:
    """Map the model's type onto the allow-list. password/captcha stay so they can be dropped."""
    t = str(value or "text").strip().lower()
    if t in _KEEP_TYPES:
        return t
    return "text"


def _data_uri(image: bytes, content_type: str) -> str:
    encoded = base64.b64encode(image).decode("ascii")
    return f"data:{content_type};base64,{encoded}"


def _inventory(dom: dict[str, Any] | None) -> str:
    dom = dom or {}
    fields = []
    raw = dom.get("fields") or []
    if not isinstance(raw, list):
        raw = []
    for f in raw[:100]:
        if not isinstance(f, dict) or not str(f.get("key") or "").strip():
            continue
        opts = f.get("options") if isinstance(f.get("options"), list) else []
        fields.append(
            {
                "key": str(f.get("key")).strip()[:80],
                "label": str(f.get("label") or "")[:200],
                "type": str(f.get("type") or ""),
                "required": bool(f.get("required")),
                "options": [str(o)[:80] for o in opts[:60]],
                "value": "" if f.get("value") is None else str(f.get("value"))[:500],
            }
        )
    text = dom.get("text")
    return json.dumps(
        {"text": "" if text is None else str(text)[:8000], "fields": fields},
        ensure_ascii=False,
    )


def build_prompt(dom: dict[str, Any] | None) -> str:
    return f"{SCREEN_PROMPT}\nDOM INVENTORY:\n{_inventory(dom)}"


def parse_screen(text: str) -> dict[str, Any]:
    """extract_json + a loose field check. Raises ExtractError (safe to show a model)."""
    obj = extract_json(text)
    raw_fields = obj.get("fields", [])
    if raw_fields is None:
        raw_fields = []
    if not isinstance(raw_fields, list):
        raise ExtractError("fields is not a list")
    fields: list[dict[str, Any]] = []
    for f in raw_fields:
        if not isinstance(f, dict):
            continue
        key = str(f.get("key") or "").strip()
        if not key:
            continue
        item: dict[str, Any] = {"key": key}
        if f.get("label"):
            item["label"] = str(f["label"]).strip()
        if f.get("type"):
            item["type"] = normalize_type(f["type"])
        if "required" in f:
            item["required"] = as_bool(f["required"])
        if isinstance(f.get("options"), list):
            item["options"] = [str(o) for o in f["options"][:200]]
        if "value" in f and f.get("value") is not None:
            item["value"] = str(f["value"])
        if "notes" in f and f.get("notes") is not None:
            item["notes"] = str(f["notes"])
        fields.append(item)
    page_text = obj.get("text")
    return {
        "text": "" if page_text is None else str(page_text),
        "fields": fields,
    }


def _user_message(prompt: str, data_uri: str) -> dict[str, Any]:
    return {
        "role": "user",
        "content": [
            {"type": "text", "text": prompt},
            {"type": "image_url", "image_url": {"url": data_uri}},
        ],
    }


async def read(
    image: bytes,
    content_type: str,
    dom: dict[str, Any] | None = None,
) -> tuple[dict[str, Any], list[str]]:
    """Call the vision model. One retry when the reply is not the JSON object.

    Returns (parsed page, notes). Raises SarvamError or ExtractError.
    The image is not logged.
    """
    notes: list[str] = []
    prompt = build_prompt(dom)
    messages = [_user_message(prompt, _data_uri(image, content_type))]
    out = await vision.complete(messages)
    try:
        return parse_screen(out), notes
    except ExtractError as e:
        log.warning("vision: invalid JSON (%s), retrying once", e)
        notes.append(f"vision output invalid ({e}); retried once")
        retry = [
            *messages,
            {"role": "assistant", "content": out[:2000]},
            {
                "role": "user",
                "content": (
                    f"That was not valid: {e}. Reply with ONLY the JSON object, "
                    'nothing else. Format: {"text": "...", "fields": [...]}.'
                ),
            },
        ]
        out2 = await vision.complete(retry)
        return parse_screen(out2), notes
