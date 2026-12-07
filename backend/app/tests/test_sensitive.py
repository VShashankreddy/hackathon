"""Sensitive-field word list: what TalkFill never reads into a prompt or fills."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from app import sensitive
from app.services import clean_page, is_sensitive

JS = Path(__file__).resolve().parents[3] / "extension" / "lib" / "sensitive.js"


@pytest.mark.parametrize(
    "label",
    ["Pin Code", "Pincode", "PINCODE", "pin-code", "Postal code", "Footpath", "Spinning", "Guide"],
)
def test_allowed(label: str):
    assert not sensitive.matches(label)
    assert not is_sensitive("tf_1", label)


@pytest.mark.parametrize(
    "label",
    [
        "PIN",
        "mPIN",
        "UPI PIN",
        "ATM PIN",
        "OTP",
        "mobileOtp",
        "txtOTP",
        "otp_code",
        "OTPVerify",
        "One Time Password",
        "Password",
        "Captcha",
        "Security Code",
        "Verification code",
        "Aadhaar No",
        "aadharNumber",
        "UID",
    ],
)
def test_blocked(label: str):
    assert sensitive.matches(label)
    assert is_sensitive("tf_1", label)


def test_key_is_checked_as_well_as_label():
    assert is_sensitive("txtMobileOTP", "Enter code")
    assert not is_sensitive("pincode", "Pincode")


def test_clean_page_keeps_pincode_and_drops_pin():
    page = clean_page(
        {
            "fields": [
                {"key": "pin_code", "label": "Pin Code", "type": "text"},
                {"key": "pin", "label": "PIN", "type": "text"},
                {"key": "street", "label": "Footpath / Street", "type": "text"},
            ]
        }
    )
    assert [f["key"] for f in page["fields"]] == ["pin_code", "street"]


def _between_markers(text: str) -> str:
    m = re.search(r"SENSITIVE_PATTERN_START(.*?)SENSITIVE_PATTERN_END", text, re.S)
    assert m, "markers missing"
    return m.group(1)


def test_extension_pattern_matches_backend():
    """extension/lib/sensitive.js must use the same pattern string as app/sensitive.py."""
    if not JS.exists():  # backend-only checkout (e.g. inside the Docker image)
        pytest.skip("extension/ not present")
    block = _between_markers(JS.read_text(encoding="utf-8"))
    pieces = re.findall(r'"((?:[^"\\]|\\.)*)"', block)
    js_pattern = "".join(pieces).encode().decode("unicode_escape")
    assert js_pattern == sensitive.PATTERN
