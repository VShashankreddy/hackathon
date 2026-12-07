"""Validate + canonicalize proposed actions (from the LLM or the rule parser).

Every action is normalized to official portal format or rejected with a reason.
This is the last line of defence: the LLM is never trusted on format.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Any

from rapidfuzz import fuzz

from app.forms import cpgrams
from app.parse import normalize as N

FUZZY_THRESHOLD = 85

# Reason codes → English text (readback.py localizes the codes).
REASONS = {
    "digits6": "must be 6 digits",
    "pin_zero": "cannot start with 0",
    "mobile10": "must be 10 digits starting with 6-9",
    "phone_digits": "must be 6-15 digits",
    "email_invalid": "is not a valid e-mail address",
    "not_option": "is not in the list",
    "state_first": "choose the state first",
    "name_invalid": "should contain letters only",
    "empty": "was empty",
    "captcha": "TalkFill never fills the security code",
    "unknown_field": "is not a field on this form",
}


@dataclass
class Result:
    actions: list[dict[str, Any]] = field(default_factory=list)
    rejected: list[dict[str, Any]] = field(default_factory=list)

    def reject(self, fid: str, value: Any, code: str) -> None:
        self.rejected.append({"field": fid, "value": value, "reason": REASONS[code], "code": code})


def _gender(value: str) -> str | None:
    from app.parse.rule_parser import detect_gender  # local import: avoid cycle

    v = value.strip()
    for opt in cpgrams.GENDER_OPTIONS:
        if v.lower() == opt.lower():
            return opt
    return detect_gender(v)


def match_option(query: str, options: list[str]) -> str | None:
    """Fuzzy-match a spoken place name to an exact option (aliases + rapidfuzz)."""
    if not query.strip() or not options:
        return None
    opt_keys = {N.match_key(o): o for o in options}
    alias_keys = {N.match_key(a): t for a, t in cpgrams.aliases().items() if t in options}
    words = N.translit(query).split()
    # Try the whole phrase, then 1-3 word windows (speech adds filler words).
    candidates = [query] + [
        " ".join(words[i : i + n]) for n in (3, 2, 1) for i in range(len(words) - n + 1)
    ]
    best: tuple[float, str] | None = None
    for cand in candidates:
        k = N.match_key(cand)
        if not k:
            continue
        if k in opt_keys:
            return opt_keys[k]
        if k in alias_keys:
            return alias_keys[k]
        variants = {k, k.replace("v", "w"), k.replace("w", "v")}
        for table in (opt_keys, alias_keys):
            for ok, target in table.items():
                score = max(fuzz.ratio(v, ok) for v in variants)
                if score >= FUZZY_THRESHOLD and (best is None or score > best[0]):
                    best = (score, target)
    return best[1] if best else None


def validate_actions(
    proposed: list[dict[str, Any]], form_state: dict[str, str] | None = None
) -> Result:
    form_state = form_state or {}
    res = Result()
    # Last value wins if a field appears twice; keep schema order.
    latest: dict[str, dict[str, Any]] = {}
    for a in proposed:
        fid = str(a.get("field", "")).strip()
        if fid == "captcha":
            res.reject(fid, a.get("value"), "captcha")
            continue
        if fid not in cpgrams.FIELD_IDS:
            res.reject(fid, a.get("value"), "unknown_field")
            continue
        latest[fid] = a

    state_now = form_state.get("state", "")
    for fid in cpgrams.FIELD_IDS:
        a = latest.get(fid)
        if a is None:
            continue
        op = a.get("op", "set")
        if op == "clear":
            res.actions.append({"field": fid, "op": "clear", "value": ""})
            if fid == "state":
                state_now = ""
            continue
        raw = "" if a.get("value") is None else str(a.get("value"))
        if not raw.strip():
            res.reject(fid, raw, "empty")
            continue
        value = _canon(fid, raw, state_now, res)
        if value is None:
            continue
        res.actions.append({"field": fid, "op": "set", "value": value})
        if fid == "state":
            state_now = value  # district (later in schema order) validates against it
    return res


def _canon(fid: str, raw: str, state: str, res: Result) -> str | None:
    if fid == "name":
        v = N.normalize_name(raw)
        if not v or not re.fullmatch(r"[A-Za-z][A-Za-z .]*", v):
            res.reject(fid, raw, "name_invalid")
            return None
        return v
    if fid == "gender":
        v = _gender(raw)
        if not v:
            res.reject(fid, raw, "not_option")
        return v
    if fid == "address":
        v = N.normalize_address(raw)[:250]
        if not v:
            res.reject(fid, raw, "empty")
            return None
        return v
    if fid == "country":
        v = match_option(raw, cpgrams.COUNTRY_OPTIONS)
        if not v:
            res.reject(fid, raw, "not_option")
        return v
    if fid == "state":
        v = match_option(raw, cpgrams.states())
        if not v:
            res.reject(fid, raw, "not_option")
        return v
    if fid == "district":
        if not state:
            res.reject(fid, raw, "state_first")
            return None
        v = match_option(raw, cpgrams.districts(state) or [])
        if not v:
            res.reject(fid, raw, "not_option")
        return v
    if fid == "pincode":
        d = N.spoken_digits(raw)
        if len(d) != 6:
            res.reject(fid, d or raw, "digits6")
            return None
        if d[0] == "0":
            res.reject(fid, d, "pin_zero")
            return None
        return d
    if fid == "mobile":
        d = N.normalize_mobile(raw)
        if not re.fullmatch(r"[6-9][0-9]{9}", d):
            res.reject(fid, d or raw, "mobile10")
            return None
        return d
    if fid == "phone":
        d = N.spoken_digits(raw)
        if not re.fullmatch(r"[0-9]{6,15}", d):
            res.reject(fid, d or raw, "phone_digits")
            return None
        return d
    if fid == "email":
        v = N.normalize_email(raw)
        if not N.EMAIL_RE.match(v):
            res.reject(fid, v or raw, "email_invalid")
            return None
        return v
    return None


def missing_required(values: dict[str, str]) -> list[str]:
    """Required fields TalkFill can fill that are still empty (captcha excluded)."""
    return [
        f["id"]
        for f in cpgrams.FIELDS
        if f["required"] and f.get("auto_fill", True) and not str(values.get(f["id"], "")).strip()
    ]


_EMAILISH = re.compile(r"(?:^|[^a-z])e[-_\s]?mail(?:[^a-z]|$)", re.I)
_MOBILEISH = re.compile(r"(?:^|[^a-z])(?:mobile|cell[-_\s]?phone)(?:[^a-z]|$)", re.I)
_PINISH = re.compile(
    r"(?:^|[^a-z])(?:pin[-_\s]?code|pincode|postal[-_\s]?code)(?:[^a-z]|$)",
    re.I,
)


def _looks(fid: str, meta: dict[str, Any], rx: re.Pattern[str]) -> bool:
    return rx.search(f"{fid} {meta.get('label') or ''}") is not None


def _canon_generic(
    fid: str, meta: dict[str, Any], raw: str, res: Result, *, dependent: bool = False
) -> None:
    """One non-CPGRAMS field. A checkbox is kept as typed (not parsed as an email).

    dependent: a select set after another select this turn. Its options on the
    page may still be the old list (District before the new State's list loads),
    so an unknown value is passed on and the filler waits for the option.
    """
    ftype = str(meta.get("type") or "text").lower()
    opts = [str(o) for o in (meta.get("options") or []) if str(o).strip()]
    if opts and ftype == "checkbox":
        # A choice group (Google Forms checkboxes): one or more options.
        parts = [p for p in re.split(r"\s*(?:,|;|/|&|\band\b|\baur\b)\s*", raw, flags=re.I) if p]
        picked = []
        for p in parts:
            v = match_option(p, opts)
            if not v:
                res.reject(fid, raw, "not_option")
                return
            if v not in picked:
                picked.append(v)
        res.actions.append({"field": fid, "op": "set", "value": ", ".join(picked)})
        return
    if opts:
        v = match_option(raw, opts)
        if not v and dependent:
            v = N.translit(raw).strip()[:200] or None
        if not v:
            res.reject(fid, raw, "not_option")
            return
        res.actions.append({"field": fid, "op": "set", "value": v})
        return
    if ftype == "checkbox":
        res.actions.append({"field": fid, "op": "set", "value": raw.strip()[:500]})
        return
    if _looks(fid, meta, _EMAILISH):
        v = N.normalize_email(raw)
        if not N.EMAIL_RE.match(v):
            res.reject(fid, v or raw, "email_invalid")
            return
        res.actions.append({"field": fid, "op": "set", "value": v})
        return
    if _looks(fid, meta, _MOBILEISH):
        d = N.normalize_mobile(raw)
        if not re.fullmatch(r"[6-9][0-9]{9}", d):
            res.reject(fid, d or raw, "mobile10")
            return
        res.actions.append({"field": fid, "op": "set", "value": d})
        return
    if _looks(fid, meta, _PINISH):
        d = N.spoken_digits(raw)
        if len(d) != 6:
            res.reject(fid, d or raw, "digits6")
            return
        if d[0] == "0":
            res.reject(fid, d, "pin_zero")
            return
        res.actions.append({"field": fid, "op": "set", "value": d})
        return
    v = N.translit(raw).strip()[:500]
    if N.has_indic(raw):
        # Spoken names / places in any Indian script → Latin, Title Case (ரவி குமார் → Ravi Kumar).
        v = " ".join(w[:1].upper() + w[1:] for w in v.split(" "))
    if not v:
        res.reject(fid, raw, "empty")
        return
    res.actions.append({"field": fid, "op": "set", "value": v})


def _label_norm(s: str) -> str:
    """Label for matching: lower case, no "*", no punctuation, single spaces."""
    s = re.sub(r"[*:()\[\]{}.,;!?'\"/\\_-]+", " ", str(s or "").lower())
    return re.sub(r"\s+", " ", s).strip()


def map_field_key(name: str, fields: list[dict[str, Any]]) -> str | None:
    """The page key a model / rule-parser field name refers to, or None.

    Exact key → case-insensitive key → label (case, "*" and punctuation ignored).
    A tier that matches more than one field is ambiguous and is skipped.
    """
    name = str(name or "").strip()
    if not name:
        return None
    keys = [str(f.get("key") or "").strip() for f in fields if isinstance(f, dict)]
    if name in keys:
        return name
    folded = [k for k in keys if k.casefold() == name.casefold()]
    if len(folded) == 1:
        return folded[0]
    want = _label_norm(name)
    if not want:
        return None
    labelled = [
        (str(f.get("key")).strip(), _label_norm(str(f.get("label") or "")))
        for f in fields
        if isinstance(f, dict) and f.get("key")
    ]
    squashed = want.replace(" ", "")
    for same in (lambda lab: lab == want, lambda lab: lab.replace(" ", "") == squashed):
        hits = [k for k, lab in labelled if lab and same(lab)]
        if len(hits) == 1:
            return hits[0]
        if hits:
            return None  # ambiguous
    return None


def is_replica(page: dict[str, Any]) -> bool:
    """The CPGRAMS replica (localhost:5173) says so; old callers send only CPGRAMS ids."""
    form = page.get("form")
    if form:
        return form == "cpgrams-replica"
    keys = {str(f.get("key")) for f in page.get("fields") or [] if isinstance(f, dict)}
    return bool(keys) and keys <= set(cpgrams.FIELD_IDS)


def validate_page_actions(
    proposed: list[dict[str, Any]],
    form_state: dict[str, str] | None,
    fields: list[dict[str, Any]],
    *,
    replica: bool = False,
) -> Result:
    """Validate actions for whatever fields this page actually has.

    Every field name is first mapped to a real key on this page (map_field_key).
    On the replica, CPGRAMS ids go through validate_actions (state → district list,
    pincode, mobile, gender). Other pages use their own options; a dependent
    select (District after State in the same turn) is checked by the filler.
    """
    from app.services import is_sensitive

    form_state = form_state or {}
    res = Result()
    mapped: list[dict[str, Any]] = []
    for a in proposed:
        raw_name = str(a.get("field", "")).strip()
        key = map_field_key(raw_name, fields)
        if key is None and replica and raw_name in cpgrams.FIELD_IDS:
            key = raw_name  # captcha and the replica's own ids
        if key is None:
            if raw_name and is_sensitive(raw_name):
                res.reject(raw_name, a.get("value"), "captcha")
            else:
                res.reject(raw_name, a.get("value"), "unknown_field")
            continue
        mapped.append({**a, "field": key})

    cpgrams_actions: list[dict[str, Any]] = []
    other: list[dict[str, Any]] = []
    for a in mapped:
        if replica and a["field"] in cpgrams.FIELD_IDS:
            cpgrams_actions.append(a)
        else:
            other.append(a)
    sub = validate_actions(cpgrams_actions, form_state)
    res.actions.extend(sub.actions)
    res.rejected.extend(sub.rejected)

    by_key: dict[str, dict[str, Any]] = {}
    for f in fields:
        if isinstance(f, dict) and str(f.get("key") or "").strip():
            by_key[str(f["key"]).strip()] = f

    latest: dict[str, dict[str, Any]] = {}
    for a in other:
        fid = str(a.get("field", "")).strip()
        meta = by_key.get(fid)
        label = str(meta.get("label") or "") if meta else ""
        ftype = str(meta.get("type") or "") if meta else ""
        if not fid:
            res.reject("", a.get("value"), "unknown_field")
            continue
        if is_sensitive(fid, label, ftype):
            res.reject(fid, a.get("value"), "captcha")
            continue
        if meta is None:
            res.reject(fid, a.get("value"), "unknown_field")
            continue
        latest[fid] = a

    select_before = False  # an earlier select set this turn may reload this one's options
    for fid, meta in by_key.items():
        a = latest.get(fid)
        if a is None:
            continue
        if a.get("op") == "clear":
            res.actions.append({"field": fid, "op": "clear", "value": ""})
            continue
        raw = "" if a.get("value") is None else str(a.get("value"))
        if not raw.strip():
            res.reject(fid, raw, "empty")
            continue
        is_select = str(meta.get("type") or "") == "select"
        _canon_generic(fid, meta, raw, res, dependent=is_select and select_before)
        if is_select:
            select_before = True
    return res


def apply(values: dict[str, str], actions: list[dict[str, Any]]) -> dict[str, str]:
    out = dict(values)
    for a in actions:
        out[a["field"]] = a["value"] if a["op"] == "set" else ""
        if a["field"] == "state" and a["op"] == "set" and values.get("state") != a["value"]:
            if not any(x["field"] == "district" for x in actions):
                out["district"] = ""
    return out
