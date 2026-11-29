"""CPGRAMS citizen registration form: field schema and reference data.

Mirrors https://pgportal.gov.in/Registration (labels and order). The schema is
served to the frontend and (from M2) embedded in the LLM mapping prompt.
"""

from __future__ import annotations

import json
from functools import lru_cache
from pathlib import Path
from typing import Any

DATA_FILE = Path(__file__).parent / "data" / "states_districts.json"

FORM_ID = "cpgrams"
FORM_TITLE = "CPGRAMS — Citizen Registration"

GENDER_OPTIONS = ["Male", "Female", "Transgender"]
COUNTRY_OPTIONS = ["India"]

# Sent to Sarvam STT as `keyterms` (max 50). District names of the chosen state
# may be appended at call time, see `stt_keyterms`.
BASE_KEYTERMS = [
    "Aadhaar",
    "Pincode",
    "CPGRAMS",
    "Telangana",
    "Andhra Pradesh",
    "Hanamkonda",
    "Warangal",
    "Hyderabad",
    "Kazipet",
    "Mandal",
    "District",
    "Gmail",
    "email",
]
MAX_KEYTERMS = 50


@lru_cache
def _data() -> dict[str, Any]:
    with DATA_FILE.open(encoding="utf-8") as f:
        return json.load(f)


def states() -> list[str]:
    return sorted(_data()["states"].keys())


def districts(state: str) -> list[str] | None:
    """Districts for a state (case-insensitive exact name), or None if unknown."""
    by_lower = {k.lower(): v for k, v in _data()["states"].items()}
    found = by_lower.get(state.strip().lower())
    return sorted(found) if found is not None else None


def aliases() -> dict[str, str]:
    return dict(_data()["aliases"])


def stt_keyterms(state: str | None = None) -> list[str]:
    terms = list(BASE_KEYTERMS)
    extra = (districts(state) or []) if state else []
    for d in extra:
        if len(terms) >= MAX_KEYTERMS:
            break
        if d not in terms:
            terms.append(d)
    return terms[:MAX_KEYTERMS]


FIELDS: list[dict[str, Any]] = [
    {
        "id": "name",
        "label": "Name",
        "type": "text",
        "required": True,
        "format": "Title Case, Latin script, letters/spaces/dots only",
        "pattern": r"^[A-Za-z][A-Za-z .]*$",
        "max_length": 100,
    },
    {
        "id": "gender",
        "label": "Gender",
        "type": "radio",
        "required": True,
        "options": GENDER_OPTIONS,
        "format": "exactly one of the options",
    },
    {
        "id": "address",
        "label": "Address",
        "type": "textarea",
        "required": True,
        "format": "Latin script; keep house numbers like 12-4-88 intact",
        "max_length": 250,
    },
    {
        "id": "country",
        "label": "Country",
        "type": "select",
        "required": True,
        "options": COUNTRY_OPTIONS,
        "default": "India",
        "format": "exact option text",
    },
    {
        "id": "state",
        "label": "State",
        "type": "select",
        "required": True,
        "options_endpoint": "/api/forms/cpgrams/states",
        "format": "exact option text",
    },
    {
        "id": "district",
        "label": "District",
        "type": "select",
        "required": True,
        "depends_on": "state",
        "options_endpoint": "/api/forms/cpgrams/districts?state={state}",
        "format": "exact option text; options load only after state is chosen",
    },
    {
        "id": "pincode",
        "label": "Pincode",
        "type": "text",
        "required": True,
        "format": "exactly 6 digits, first digit 1-9",
        "pattern": r"^[1-9][0-9]{5}$",
        "inputmode": "numeric",
        "max_length": 6,
    },
    {
        "id": "mobile",
        "label": "Mobile Number",
        "type": "text",
        "required": True,
        "format": "exactly 10 digits starting 6-9 (strip +91 / leading 0)",
        "pattern": r"^[6-9][0-9]{9}$",
        "inputmode": "numeric",
        "max_length": 10,
    },
    {
        "id": "phone",
        "label": "Phone Number",
        "type": "text",
        "required": False,
        "format": "digits only",
        "pattern": r"^[0-9]{6,15}$",
        "inputmode": "numeric",
        "max_length": 15,
    },
    {
        "id": "email",
        "label": "E-mail Address",
        "type": "email",
        "required": False,
        "format": "lowercase valid email; spoken 'at the rate'/'at' -> @, 'dot' -> .",
        "max_length": 100,
    },
    {
        "id": "captcha",
        "label": "Security Code",
        "type": "captcha",
        "required": True,
        "auto_fill": False,
        "format": "typed by the human only — TalkFill never fills this",
    },
]

FIELD_IDS = [f["id"] for f in FIELDS]
FILLABLE_FIELD_IDS = [f["id"] for f in FIELDS if f.get("auto_fill", True)]


def schema() -> dict[str, Any]:
    return {
        "form_id": FORM_ID,
        "title": FORM_TITLE,
        "source_url": "https://pgportal.gov.in/Registration",
        "fields": FIELDS,
        "fill_order": FIELD_IDS,
        "states": states(),
    }
