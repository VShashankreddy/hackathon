"""Fields TalkFill never reads into a prompt or fills: captcha, password, OTP, PIN, Aadhaar.

The same pattern lives in extension/lib/sensitive.js (between the
`SENSITIVE_PATTERN` markers); test_sensitive.py checks the two match.

Names are normalised first: camelCase / underscores / hyphens become spaces
and everything is lower-cased, so "mobileOtp", "txtOTP" and "otp_code" all
contain the word "otp", while "footpath" does not. "Pin Code" / "Pincode" /
"Postal code" are allowed; a bare "PIN", "mPIN", "UPI PIN" or "ATM PIN" is not.
"""

from __future__ import annotations

import re

# SENSITIVE_PATTERN_START
PATTERN = (
    r"captcha|security code|verification code|password|passcode|\botp|one time password"
    r"|\bm ?pin\b|\bupi pin\b|\batm pin\b|\bpin\b(?! ?code)|aadhaar|aadhar|\buid\b"
)
# SENSITIVE_PATTERN_END

_RE = re.compile(PATTERN)


def normalize(text: str) -> str:
    """'mobileOtp' → 'mobile otp', 'OTPVerify' → 'otp verify', 'otp_code' → 'otp code'."""
    s = str(text or "")
    s = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", s)
    s = re.sub(r"([A-Z]+)([A-Z][a-z])", r"\1 \2", s)
    s = re.sub(r"[_\-./:]+", " ", s)
    return re.sub(r"\s+", " ", s).strip().lower()


def matches(*parts: str) -> bool:
    """True when any part (key, name, id, label) names a sensitive field."""
    return any(_RE.search(normalize(p)) for p in parts if p)
