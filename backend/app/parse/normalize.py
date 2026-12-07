"""Normalization helpers: Indic → Latin, spoken numbers → digits, emails, names.

Used by both the rule parser (Demo Mode) and the validator (which double-checks
LLM output), so every value ends up in official portal format.
"""

from __future__ import annotations

import re
import unicodedata

# ---------------------------------------------------------------- transliteration
# Telugu (U+0C00) and Devanagari (U+0900) blocks share the ISCII layout, so one
# offset-keyed table covers both. Simplified Latin: long vowels map to short.
_CONSONANTS = {
    0x15: "k",
    0x16: "kh",
    0x17: "g",
    0x18: "gh",
    0x19: "ng",
    0x1A: "ch",
    0x1B: "chh",
    0x1C: "j",
    0x1D: "jh",
    0x1E: "ny",
    0x1F: "t",
    0x20: "th",
    0x21: "d",
    0x22: "dh",
    0x23: "n",
    0x24: "t",
    0x25: "th",
    0x26: "d",
    0x27: "dh",
    0x28: "n",
    0x29: "n",
    0x2A: "p",
    0x2B: "ph",
    0x2C: "b",
    0x2D: "bh",
    0x2E: "m",
    0x2F: "y",
    0x30: "r",
    0x31: "r",
    0x32: "l",
    0x33: "l",
    0x34: "l",
    0x35: "v",
    0x36: "sh",
    0x37: "sh",
    0x38: "s",
    0x39: "h",
}
_VOWELS = {
    0x05: "a",
    0x06: "a",
    0x07: "i",
    0x08: "i",
    0x09: "u",
    0x0A: "u",
    0x0B: "ru",
    0x0D: "e",
    0x0E: "e",
    0x0F: "e",
    0x10: "ai",
    0x11: "o",
    0x12: "o",
    0x13: "o",
    0x14: "au",
}
_SIGNS = {
    0x3E: "a",
    0x3F: "i",
    0x40: "i",
    0x41: "u",
    0x42: "u",
    0x43: "ru",
    0x45: "e",
    0x46: "e",
    0x47: "e",
    0x48: "ai",
    0x49: "o",
    0x4A: "o",
    0x4B: "o",
    0x4C: "au",
}
_VIRAMA = 0x4D
_ANUSVARA = 0x02
_VISARGA = 0x03
_CANDRABINDU = 0x01
_NUKTA = 0x3C  # Devanagari only: ज़ → z, फ़ → f
_NUKTA_MAP = {"j": "z", "ph": "f", "k": "q", "d": "r"}
_DIGIT0 = 0x66
# Every Indic block uses the same layout (ISCII order), so one offset table covers
# all the scripts Sarvam STT can return.
_BLOCKS = {
    0x0900: "deva",  # Hindi, Marathi
    0x0980: "beng",  # Bengali
    0x0A00: "guru",  # Punjabi
    0x0A80: "gujr",  # Gujarati
    0x0B00: "orya",  # Odia
    0x0B80: "taml",  # Tamil
    0x0C00: "telu",  # Telugu
    0x0C80: "knda",  # Kannada
    0x0D00: "mlym",  # Malayalam
}
# Scripts that pronounce the final inherent vowel (రవి, ರವಿ keep it; रमेश drops it).
_KEEP_FINAL_A = {"telu", "knda", "mlym", "taml"}
# Malayalam chillu letters: a final consonant with no vowel (കുമാർ → kumar).
_CHILLU = {"\u0d7a": "n", "\u0d7b": "n", "\u0d7c": "r", "\u0d7d": "l", "\u0d7e": "l", "\u0d7f": "k"}


def _block(ch: str) -> tuple[str, int] | None:
    cp = ord(ch)
    for base, name in _BLOCKS.items():
        if base <= cp < base + 0x80:
            return name, cp - base
    return None


def has_indic(text: str) -> bool:
    return any(_block(c) for c in text)


def _translit_word(word: str) -> str:
    out: list[str] = []
    pending_a = False  # consonant waiting for its inherent vowel
    script = None
    i = 0
    while i < len(word):
        ch = word[i]
        if ch in _CHILLU:
            if pending_a:
                out.append("a")
            out.append(_CHILLU[ch])
            pending_a = False
            i += 1
            continue
        b = _block(ch)
        if not b:
            if pending_a:
                out.append("a")
                pending_a = False
            out.append(ch)
            i += 1
            continue
        script, off = b
        if off in _CONSONANTS:
            if pending_a:
                out.append("a")
            cons = _CONSONANTS[off]
            if i + 1 < len(word) and _block(word[i + 1]) == (script, _NUKTA):
                cons = _NUKTA_MAP.get(cons, cons)
                i += 1
            out.append(cons)
            pending_a = True
        elif off in _SIGNS:
            out.append(_SIGNS[off])
            pending_a = False
        elif off == _VIRAMA:
            pending_a = False
        elif off in _VOWELS:
            if pending_a:
                out.append("a")
                pending_a = False
            out.append(_VOWELS[off])
        elif off in (_ANUSVARA, _CANDRABINDU):
            if pending_a:
                out.append("a")
                pending_a = False
            out.append("n")
        elif off == _VISARGA:
            if pending_a:
                out.append("a")
                pending_a = False
            out.append("h")
        elif _DIGIT0 <= off <= _DIGIT0 + 9:
            if pending_a:
                out.append("a")
                pending_a = False
            out.append(str(off - _DIGIT0))
        i += 1
    # Hindi drops the final inherent schwa (रमेश → ramesh); Telugu keeps it.
    if pending_a and script in _KEEP_FINAL_A:
        out.append("a")
    return "".join(out)


# Known words where phonetic transliteration differs from the official spelling.
LEXICON = {
    # Telugu
    "కాజీపేట": "Kazipet",
    "కాజీపేట్": "Kazipet",
    "హైదరాబాద్": "Hyderabad",
    "సికింద్రాబాద్": "Secunderabad",
    "వరంగల్": "Warangal",
    "వరంగల్లు": "Warangal",
    "హన్మకొండ": "Hanamkonda",
    "హనుమకొండ": "Hanamkonda",
    "హనమకొండ": "Hanamkonda",
    "తెలంగాణ": "Telangana",
    "ఆంధ్రప్రదేశ్": "Andhra Pradesh",
    "ఆంధ్ర": "Andhra",
    "ప్రదేశ్": "Pradesh",
    "విజయవాడ": "Vijayawada",
    "విశాఖపట్నం": "Visakhapatnam",
    "కరీంనగర్": "Karimnagar",
    "ఖమ్మం": "Khammam",
    "నల్గొండ": "Nalgonda",
    "రంగారెడ్డి": "Ranga Reddy",
    "కుమార్": "Kumar",
    "రమేష్": "Ramesh",
    "రెడ్డి": "Reddy",
    "జీమెయిల్": "gmail",
    "కామ్": "com",
    "డాట్": "dot",
    # Hindi
    "काजीपेट": "Kazipet",
    "काज़ीपेट": "Kazipet",
    "हैदराबाद": "Hyderabad",
    "वारंगल": "Warangal",
    "वरंगल": "Warangal",
    "हनमकोंडा": "Hanamkonda",
    "हनुमकोंडा": "Hanamkonda",
    "हन्मकोंडा": "Hanamkonda",
    "तेलंगाना": "Telangana",
    "आंध्र": "Andhra",
    "प्रदेश": "Pradesh",
    "उत्तर": "Uttar",
    "दिल्ली": "Delhi",
    "लखनऊ": "Lucknow",
    "रमेश": "Ramesh",
    "कुमार": "Kumar",
    "जीमेल": "gmail",
    "कॉम": "com",
    "डॉट": "dot",
}


def translit(text: str) -> str:
    """Indic script → Latin (lexicon first, then phonetic). Latin text is untouched."""
    text = unicodedata.normalize("NFC", text).replace("‌", "").replace("‍", "")
    if not has_indic(text):
        return text
    parts = re.split(r"(\s+)", text)
    out = []
    for p in parts:
        core = p.strip(".,!?;:\"'()…।")
        if core in LEXICON:
            out.append(p.replace(core, LEXICON[core]))
        elif has_indic(p):
            out.append(_translit_word(p))
        else:
            out.append(p)
    return "".join(out)


# ---------------------------------------------------------------- numbers
_NUMBER_WORDS: dict[str, str] = {}
for _digit, _words in {
    "0": "zero oh o shunya shoonya sunya sifar शून्य जीरो ज़ीरो सुन्ना సున్నా సున్న జీరో",
    "1": "one ek एक वन ఒకటి ఒకటీ వన్",
    "2": "two do दो टू రెండు టూ",
    "3": "three teen तीन थ्री మూడు త్రీ",
    "4": "four char chaar चार फोर ఫోర్ నాలుగు",
    "5": "five paanch panch पांच पाँच फाइव ఐదు అయిదు ఫైవ్",
    "6": "six chhe chhah chah che cheh छह छः छे सिक्स ఆరు సిక్స్",
    "7": "seven saat सात सेवन ఏడు సెవెన్",
    "8": "eight aath आठ एट ఎనిమిది ఎయిట్",
    "9": "nine nau नौ नाइन తొమ్మిది నైన్",
}.items():
    for _w in _words.split():
        _NUMBER_WORDS[_w] = _digit

_REPEAT = {
    "double": 2,
    "डबल": 2,
    "డబుల్": 2,
    "triple": 3,
    "ट्रिपल": 3,
    "ట్రిపుల్": 3,
}
_INDIC_DIGITS = str.maketrans(
    "".join(chr(base + 0x66 + d) for base in _BLOCKS for d in range(10)),
    "0123456789" * len(_BLOCKS),
)


def spoken_digits(text: str) -> str:
    """Extract a digit string from mixed digits / spoken digit words.

    "nau aath 4 double five" → "98455". Non-number words are ignored.
    """
    text = text.translate(_INDIC_DIGITS).lower()
    tokens = re.findall(r"[0-9]+|[^\s0-9,.\-+()/]+", text)
    out: list[str] = []
    repeat = 1
    for t in tokens:
        if t in _REPEAT:
            repeat = _REPEAT[t]
            continue
        if t.isdigit():
            # "double 55"? apply repeat to the first digit only.
            out.append(t[0] * repeat + t[1:])
        elif t in _NUMBER_WORDS:
            out.append(_NUMBER_WORDS[t] * repeat)
        else:
            continue
        repeat = 1
    return "".join(out)


def normalize_mobile(text: str) -> str:
    d = spoken_digits(text)
    if len(d) == 12 and d.startswith("91"):
        d = d[2:]
    elif len(d) == 11 and d.startswith("0"):
        d = d[1:]
    return d


# ---------------------------------------------------------------- email
_EMAIL_SPOKEN = [
    (r"\b(at\s*the\s*rate(\s*of)?|at\s*rate)\b", "@"),
    (r"एट\s*द\s*रेट|ऐट\s*द\s*रेट|एट\s*रेट|ఎట్\s*ద\s*రేట్|ఎట్\s*ది\s*రేట్|ఎట్\s*రేట్", "@"),
    (r"\b(dot|daat|dat)\b", "."),
    (r"डॉट|डोट|డాట్", "."),
    (r"\bunderscore\b|अंडरस्कोर|అండర్‌?స్కోర్", "_"),
    (r"\b(hyphen|dash)\b", "-"),
    (r"\bat\b", "@"),
]


def normalize_email(text: str) -> str:
    s = text.strip().lower()
    for pat, rep in _EMAIL_SPOKEN:
        s = re.sub(pat, f" {rep} ", s)
    s = translit(s).lower()
    s = re.sub(r"\s+", "", s)
    s = s.strip(".,;:!?")
    return s


EMAIL_RE = re.compile(r"^[a-z0-9._%+-]+@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$")


# ---------------------------------------------------------------- names / text
def title_case(text: str) -> str:
    return " ".join(w[:1].upper() + w[1:].lower() if w.isalpha() else w for w in text.split())


def normalize_name(text: str) -> str:
    s = translit(text)
    s = re.sub(r"[^A-Za-z. ]+", " ", s)
    s = re.sub(r"\s+", " ", s).strip(" .")
    return title_case(s)


def normalize_address(text: str) -> str:
    s = translit(text)
    s = re.sub(r"\s+", " ", s).strip(" ,.;:")
    words = []
    for w in s.split(" "):
        words.append(w[:1].upper() + w[1:] if w.isalpha() and w.islower() else w)
    return " ".join(words)


def match_key(text: str) -> str:
    """Key for fuzzy matching place names: Latin, lowercase, alnum only."""
    return re.sub(r"[^a-z0-9]", "", translit(text).lower())
