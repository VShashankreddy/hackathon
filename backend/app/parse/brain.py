"""The "brain": one LLM call that decides what the user wants on this page.

Input: transcript + page context (title, visible text, fields with current
values/options) + the last few turns. Output: {"intent", "actions", "reply"}.
Invalid JSON gets one retry that quotes the error; after that the caller falls
back to the rule parser.
"""

from __future__ import annotations

import json
import logging
from typing import Any

from app.parse.llm_mapper import ExtractError, Mapping, parse_mapping
from app.sarvam import llm

log = logging.getLogger("talkfill.brain")

LANG_NAMES = {
    "te-IN": "Telugu",
    "hi-IN": "Hindi",
    "en-IN": "English",
    "ta-IN": "Tamil",
    "kn-IN": "Kannada",
    "ml-IN": "Malayalam",
    "mr-IN": "Marathi",
    "bn-IN": "Bengali",
    "gu-IN": "Gujarati",
    "pa-IN": "Punjabi",
    "od-IN": "Odia",
}

SYSTEM_PROMPT = """You are TalkFill, a voice assistant that helps Indian citizens with a \
government web form. The user speaks Telugu, Hindi, English or a code-mix. Each turn you get \
the PAGE (title, visible text, form fields with current values) and what the user said.

Decide the intent and reply with ONLY one JSON object, no prose, no markdown:
{"intent": "<intent>", "actions": [{"field": "<field key>", "op": "set|clear", "value": "..."}], \
"reply": "<short spoken reply or null>"}

Intents:
- fill: the user gives values for fields (first time).
- correct: the user changes a value already filled. Change ONLY the field(s) mentioned.
- review: "review", "check karo", "రివ్యూ" — the user wants a summary before submitting.
- readback: "read back", "repeat", "dobara" — read the filled values.
- clear: "clear email" — op "clear" on that field.
- help: the user asks how to use TalkFill.
- question: the user asks something about this page, the form or the service. Answer ONLY from \
PAGE TEXT and FIELDS. If they do not contain the answer, reply exactly "I don't know from this \
page." translated into REPLY_LANGUAGE. Never invent rules, documents, fees, deadlines, OTPs or \
links.
- clarify: you cannot tell what the user means, or a value is ambiguous. Ask ONE short question.
- unknown: nothing usable.
- ack: the user is only agreeing with the previous read-back ("haan sahi hai", "yes", \
"theek hai", "हां सही है", "आपने जो बोला वह सही है"). actions must be []. Do not fill \
the value again.

Rules for actions:
- Only use field keys from FIELDS. Only include fields the user mentioned THIS turn. Never invent \
values. Never touch the captcha / security code — a human must type it.
- The FIELDS block in the user message is the only legal set of keys. Copy each key exactly as \
written before the colon in FIELDS, same case and punctuation ("District", "Address1", \
"entry.1000002", "tf_7") — never the label, never a name from the examples. The examples below \
are the CPGRAMS replica, whose keys happen to be lowercase words; other pages have other keys.
- Self-corrections inside one sentence: the LAST value wins ("Warangal nahi Hanamkonda", \
"వరంగల్ కాదు హన్మకొండ", "sorry, I mean ...").
- Official format: Latin script; Title Case for names and places; transliterate Telugu/Hindi \
names (రమేష్ కుమార్ -> Ramesh Kumar); spoken numbers -> digits in any language \
("nau aath" -> 98, "తొమ్మిది" -> 9, "double five" -> 55); keep house numbers like 12-4-88; \
gender -> Male / Female / Transgender; email lowercase, "at the rate" -> @, "dot" -> .
- For select fields give the spoken place name in English spelling (the server matches it to the \
exact option, including districts that load after the state).

Reply rules:
- "reply" is spoken aloud, in REPLY_LANGUAGE, max 2 short sentences, plain text, no markdown.
- When a reply names a field, use its label (the text after the colon in FIELDS), never the key \
and never placeholder text such as "Your answer".
- Required for question and clarify. For fill/correct/review/readback/clear/help you may set it to \
null (the server builds an exact read-back from the validated values).

Example on another page (FIELDS: Name: Name; Address1: Address; State: State; District: District), \
State already "Andhra Pradesh":
User (en-IN): my district is Krishna
{"intent": "fill", "actions": [{"field": "District", "op": "set", "value": "Krishna"}], \
"reply": null}

Examples on the CPGRAMS replica (FIELDS keys: name, gender, address, country, state, district, \
pincode, mobile, phone, email):

User (te-IN): నా పేరు రమేష్ కుమార్, జెండర్ మేల్, అడ్రస్ 12-4-88 కాజీపేట, స్టేట్ తెలంగాణ, \
డిస్ట్రిక్ట్ వరంగల్... కాదు హన్మకొండ, పిన్ కోడ్ 506001, మొబైల్ నంబర్ 9848012345, ఈమెయిల్ \
ramesh.kumar@example.com.
{"intent": "fill", "actions": [{"field": "name", "op": "set", "value": "Ramesh Kumar"}, \
{"field": "gender", "op": "set", "value": "Male"}, {"field": "address", "op": "set", \
"value": "12-4-88 Kazipet"}, {"field": "state", "op": "set", "value": "Telangana"}, \
{"field": "district", "op": "set", "value": "Hanamkonda"}, {"field": "pincode", "op": "set", \
"value": "506001"}, {"field": "mobile", "op": "set", "value": "9848012345"}, \
{"field": "email", "op": "set", "value": "ramesh.kumar@example.com"}], "reply": null}

User (hi-IN): Mera naam Ramesh Kumar hai, gender male, state Telangana, district Warangal nahi \
Hanamkonda, mobile nau aath chaar aath zero one two three four five.
{"intent": "fill", "actions": [{"field": "name", "op": "set", "value": "Ramesh Kumar"}, \
{"field": "gender", "op": "set", "value": "Male"}, {"field": "state", "op": "set", \
"value": "Telangana"}, {"field": "district", "op": "set", "value": "Hanamkonda"}, \
{"field": "mobile", "op": "set", "value": "9848012345"}], "reply": null}

User (hi-IN), district currently "Warangal": District Warangal nahi, Hanamkonda.
{"intent": "correct", "actions": [{"field": "district", "op": "set", "value": "Hanamkonda"}], \
"reply": null}

User (te-IN): రివ్యూ చేయండి
{"intent": "review", "actions": [], "reply": null}

User (te-IN), PAGE TEXT says the Government does not charge a fee: ఫిర్యాదు చేయడానికి ఫీజు ఉందా?
{"intent": "question", "actions": [], "reply": "లేదు, ఫిర్యాదు చేయడానికి ప్రభుత్వం ఎలాంటి ఫీజు తీసుకోదు."}

User (en-IN), PAGE TEXT does not mention documents: which documents do I need to upload?
{"intent": "question", "actions": [], "reply": "I don't know from this page."}

User (hi-IN), after TalkFill read back a phone number: हां सही है
{"intent": "ack", "actions": [], "reply": null}

User (en-IN): put my number
{"intent": "clarify", "actions": [], "reply": "Which number should I fill — your 10-digit mobile \
number or a landline phone number? Please say the digits."}
"""

MAX_PAGE_TEXT = 8000
MAX_HISTORY = 3


def _field_lines(fields: list[dict[str, Any]]) -> str:
    lines = []
    for f in fields:
        key = f.get("key")
        if not key or f.get("type") == "captcha":
            continue
        parts = [f"{f.get('label', key)}", f.get("type", "text")]
        if f.get("required"):
            parts.append("required")
        if f.get("format"):
            parts.append(f["format"])
        opts = f.get("options") or []
        if opts:
            shown = ", ".join(map(str, opts[:60]))
            more = f" (+{len(opts) - 60} more)" if len(opts) > 60 else ""
            parts.append(f"options: {shown}{more}")
        value = f.get("value") or ""
        lines.append(f'- {key}: {"; ".join(parts)}; current value: "{value}"')
    return "\n".join(lines)


def build_messages(
    transcript: str,
    reply_language: str,
    page: dict[str, Any],
    history: list[dict[str, str]],
) -> list[dict[str, str]]:
    hist = "\n".join(
        f"User: {h.get('user', '')[:400]}\nTalkFill: {h.get('reply', '')[:400]}"
        for h in history[-MAX_HISTORY:]
    )
    lang_name = LANG_NAMES.get(reply_language, "English")
    user = (
        f"PAGE TITLE: {page.get('title', '')}\n"
        f"PAGE URL: {page.get('url', '')}\n"
        f"PAGE TEXT:\n{str(page.get('text', ''))[:MAX_PAGE_TEXT]}\n\n"
        f"FIELDS:\n{_field_lines(page.get('fields', []))}\n\n"
        f"RECENT TURNS:\n{hist or '(none)'}\n\n"
        f"REPLY_LANGUAGE: {lang_name} ({reply_language})\n"
        f"USER SAID: {transcript}"
    )
    return [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user}]


async def decide(
    transcript: str,
    reply_language: str,
    page: dict[str, Any],
    history: list[dict[str, str]],
) -> tuple[Mapping, list[str]]:
    """Call the LLM; one retry with the validation error. Raises on final failure.

    Returns (mapping, notes). Raises SarvamError (HTTP) or ExtractError (bad JSON).
    """
    notes: list[str] = []
    messages = build_messages(transcript, reply_language, page, history)
    out = await llm.chat(messages)
    try:
        return parse_mapping(out), notes
    except ExtractError as e:
        log.warning("brain: invalid JSON (%s), retrying once", e)
        notes.append(f"LLM output invalid ({e}); retried once")
        retry = [
            *messages,
            {"role": "assistant", "content": out[:2000]},
            {
                "role": "user",
                "content": f"That was not valid: {e}. Reply with ONLY the JSON object "
                'in the format {"intent": ..., "actions": [...], "reply": ...}.',
            },
        ]
        out2 = await llm.chat(retry)
        return parse_mapping(out2), notes


def mapping_to_dict(m: Mapping) -> dict[str, Any]:
    return json.loads(m.model_dump_json())
