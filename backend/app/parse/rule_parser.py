"""Rule-based parser (Demo Mode and LLM fallback).

Splits an utterance into field segments at spoken field keywords (en / hi /
te, Latin or native script), applies self-corrections inside each segment
("Warangal nahi Hanamkonda" → Hanamkonda), and returns raw proposed actions.
validate.py turns raw values into official format.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Any

# Order matters only for readability; matching uses longest keyword first.
FIELD_KEYWORDS: dict[str, list[str]] = {
    "name": ["full name", "name", "naam", "नाम", "పేరు"],
    "gender": ["gender", "jender", "जेंडर", "लिंग", "జెండర్", "లింగం"],
    "address": ["address", "pata", "पता", "एड्रेस", "అడ్రస్", "అడ్రెస్", "చిరునామా"],
    "country": ["country", "desh", "देश", "కంట్రీ", "దేశం"],
    "state": ["state", "rajya", "राज्य", "स्टेट", "స్టేట్", "రాష్ట్రం"],
    "district": [
        "district",
        "zila",
        "jila",
        "zilla",
        "जिला",
        "ज़िला",
        "डिस्ट्रिक्ट",
        "డిస్ట్రిక్ట్",
        "జిల్లా",
    ],
    "pincode": [
        "pincode",
        "pin code",
        "postal code",
        "pin",
        "पिनकोड",
        "पिन कोड",
        "पिन",
        "పిన్కోడ్",
        "పిన్ కోడ్",
        "పిన్",
    ],
    "mobile": ["mobile number", "mobile no", "mobile", "cell", "मोबाइल", "మొబైల్"],
    "phone": ["phone number", "landline", "phone", "फ़ोन", "फोन", "ఫోన్"],
    "email": [
        "email address",
        "email id",
        "e-mail",
        "email",
        "mail id",
        "ईमेल",
        "ई-मेल",
        "ई मेल",
        "ఈమెయిల్",
        "ఈ మెయిల్",
        "ఇమెయిల్",
        "ఈ-మెయిల్",
    ],
}

# Self-correction markers: the text after the LAST marker wins.
CORRECTION_MARKERS = [
    "nahi",
    "nahin",
    "nahee",
    "नहीं",
    "नही",
    "not",
    "sorry",
    "i mean",
    "actually",
    "wrong",
    "galat",
    "गलत",
    "ग़लत",
    "కాదు",
    "తప్పు",
    "సారీ",
    "sorry i mean",
]

# Filler words stripped from segment edges.
FILLER = {
    "hai",
    "he",
    "hain",
    "mera",
    "meri",
    "mere",
    "ka",
    "ki",
    "ke",
    "is",
    "my",
    "the",
    "number",
    "no",
    "nambar",
    "num",
    "and",
    "aur",
    "then",
    "are",
    "ok",
    "okay",
    "please",
    "है",
    "हैं",
    "मेरा",
    "मेरी",
    "मेरे",
    "का",
    "की",
    "के",
    "नंबर",
    "और",
    "నా",
    "నంబర్",
    "నెంబర్",
    "అండి",
    "ది",
    "మరియు",
    "కి",
}

INTENT_KEYWORDS: dict[str, list[str]] = {
    "review": ["review", "check karo", "check kar", "check", "रिव्यू", "चेक करो", "చెక్", "రివ్యూ"],
    "readback": [
        "read back",
        "readback",
        "read it",
        "repeat",
        "dobara",
        "phir se",
        "फिर से",
        "दोबारा",
        "మళ్ళీ చెప్పు",
        "మళ్లీ చెప్పు",
        "రిపీట్",
    ],
    "help": ["help", "madad", "मदद", "सहायता", "హెల్ప్", "సహాయం"],
}
CLEAR_WORDS = [
    "clear",
    "delete",
    "remove",
    "erase",
    "hatao",
    "hata do",
    "mitao",
    "हटाओ",
    "मिटाओ",
    "हटा दो",
    "తీసేయ్",
    "తీసేయండి",
    "తొలగించు",
    "క్లియర్",
]

GENDER_WORDS: dict[str, list[str]] = {
    # Checked in this order so "female" wins over its substring "male".
    "Transgender": ["transgender", "trans", "kinnar", "ट्रांसजेंडर", "किन्नर", "ట్రాన్స్జెండర్"],
    "Female": [
        "female",
        "woman",
        "lady",
        "girl",
        "mahila",
        "aurat",
        "stree",
        "ladki",
        "फीमेल",
        "महिला",
        "स्त्री",
        "औरत",
        "लड़की",
        "ఫిమేల్",
        "ఫీమేల్",
        "ఆడ",
        "స్త్రీ",
        "మహిళ",
        "ఆడది",
    ],
    "Male": [
        "male",
        "man",
        "gents",
        "boy",
        "purush",
        "aadmi",
        "ladka",
        "मेल",
        "पुरुष",
        "आदमी",
        "लड़का",
        "మేల్",
        "మగ",
        "పురుషుడు",
        "మగవాడు",
    ],
}

# Word boundary that also treats Indic letters and combining marks as "word".
_W = r"0-9A-Za-zऀ-ॿఀ-౿"


def _kw_regex(words: list[str]) -> str:
    alts = sorted({re.escape(w) for w in words}, key=len, reverse=True)
    return rf"(?<![{_W}])(?:{'|'.join(alts)})(?![{_W}])"


def _prep(text: str) -> str:
    t = unicodedata.normalize("NFC", text).replace("‌", "").replace("‍", "")
    return t.replace("…", " ").replace("।", ".")


def detect_gender(text: str) -> str | None:
    t = _prep(text).lower()
    for opt, words in GENDER_WORDS.items():
        if re.search(_kw_regex(words), t, flags=re.IGNORECASE):
            return opt
    return None


def _strip_filler(seg: str) -> str:
    toks = seg.split()
    while toks and toks[0].strip(".,:;-").lower() in FILLER:
        toks.pop(0)
    while toks and toks[-1].strip(".,:;!?").lower() in FILLER:
        toks.pop()
    return " ".join(toks).strip(" ,.;:-")


def apply_self_correction(seg: str) -> str:
    """'Warangal nahi Hanamkonda' / 'వరంగల్ కాదు హన్మకొండ' → the part after the last marker."""
    parts = re.split(_kw_regex(CORRECTION_MARKERS), seg, flags=re.IGNORECASE)
    tail = [p for p in parts if p.strip(" ,.;:-")]
    return tail[-1] if tail else seg


def _segments(text: str) -> list[tuple[str, str]]:
    """[(field, raw segment)] in utterance order."""
    hits: list[tuple[int, int, str]] = []
    for fid, words in FIELD_KEYWORDS.items():
        for m in re.finditer(_kw_regex(words), text, flags=re.IGNORECASE):
            hits.append((m.start(), m.end(), fid))
    hits.sort()
    # Drop overlaps (e.g. "pin" inside an already matched "pin code").
    kept: list[tuple[int, int, str]] = []
    for h in hits:
        if kept and h[0] < kept[-1][1]:
            continue
        kept.append(h)
    out = []
    for i, (_s, e, fid) in enumerate(kept):
        nxt = kept[i + 1][0] if i + 1 < len(kept) else len(text)
        out.append((fid, text[e:nxt]))
    return out


def parse(text: str, form_state: dict[str, str] | None = None) -> dict[str, Any]:
    """Return {"intent": ..., "actions": [{"field","op","value"}]} (raw values)."""
    form_state = form_state or {}
    t = _prep(text).strip()
    segs = _segments(t)

    # Gender is often said without its keyword ("Priya, female, ..."): pull the
    # gender word out so it doesn't end up inside the name/address segment.
    loose_gender = None
    if not any(fid == "gender" for fid, _ in segs):
        for opt, words in GENDER_WORDS.items():
            m = re.search(_kw_regex(words), t, flags=re.IGNORECASE)
            if m:
                loose_gender = opt
                t = t[: m.start()] + "," + t[m.end() :]
                segs = _segments(t)
                break

    # clear <field>
    if re.search(_kw_regex(CLEAR_WORDS), t, flags=re.IGNORECASE) and segs:
        fields = list(dict.fromkeys(fid for fid, _ in segs))
        return {"intent": "clear", "actions": [{"field": f, "op": "clear"} for f in fields]}

    actions: list[dict[str, Any]] = []
    for fid, raw in segs:
        seg = raw
        if fid != "email":
            seg = apply_self_correction(seg)
        seg = _strip_filler(seg)
        if fid == "gender":
            g = detect_gender(seg)
            if g:
                actions.append({"field": "gender", "op": "set", "value": g})
            continue
        if seg:
            actions.append({"field": fid, "op": "set", "value": seg})

    if loose_gender and not any(a["field"] == "gender" for a in actions):
        actions.append({"field": "gender", "op": "set", "value": loose_gender})

    if not actions:
        for intent, words in INTENT_KEYWORDS.items():
            if re.search(_kw_regex(words), t, flags=re.IGNORECASE):
                return {"intent": intent, "actions": []}
        return {"intent": "unknown", "actions": []}

    correcting = any(form_state.get(a["field"]) for a in actions)
    return {"intent": "correct" if correcting else "fill", "actions": actions}
