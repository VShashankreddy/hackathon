"""POST /api/readback — honest reply after the extension's fill partly failed."""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.tests.sarvam_fakes import FakeSarvam, chat_resp

client = TestClient(app)
LLM = "/v1/chat/completions"

PAGE = {
    "url": "https://example.gov.in/apply",
    "title": "Apply",
    "text": "",
    "fields": [
        {"key": "State", "label": "State", "type": "select", "required": True,
         "options": ["Andhra Pradesh", "Telangana"]},
        {"key": "tf_7", "label": "District", "type": "select", "required": True, "options": []},
        {"key": "txtOtp", "label": "Enter OTP", "type": "text", "required": True},
        {"key": "remarks", "label": "Remarks", "type": "textarea", "required": False},
    ],
}  # fmt: skip


@pytest.fixture
def no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "sarvam_api_key", None)


def readback(**body: Any) -> dict[str, Any]:
    body.setdefault("page_context", PAGE)
    body.setdefault("intent", "correct")
    r = client.post("/api/readback", json=body)
    assert r.status_code == 200, r.text
    return r.json()


def test_failed_field_is_not_claimed_as_filled(no_key: None):
    out = readback(
        language="en-IN",
        form_state={"State": "Andhra Pradesh"},
        applied=[{"field": "State", "op": "set", "value": "Andhra Pradesh"}],
        failed=[{"field": "tf_7", "value": "Guntur", "code": "option_unavailable"}],
    )
    text = out["reply_text"]
    assert "I filled: State Andhra Pradesh." in text
    assert "Guntur" not in text  # never read back as filled
    assert "I couldn't fill District: that option is not available" in text
    assert "tf_7" not in text and "tf 7" not in text  # page label, never the key
    assert "please say it again" not in text
    assert out["missing_required"] == ["tf_7"]
    assert out["reply_source"] == "template"


@pytest.mark.parametrize(
    ("lang", "piece"),
    [
        ("te-IN", "నేను నింపలేకపోయాను"),
        ("hi-IN", "मैं नहीं भर पाया"),
        ("en-IN", "I couldn't fill District"),
    ],
)
def test_failure_phrase_per_template_language(no_key: None, lang: str, piece: str):
    out = readback(
        language=lang,
        failed=[{"field": "tf_7", "value": "Guntur", "code": "not_applied"}],
    )
    assert piece in out["reply_text"]
    assert out["language"] == lang


def test_all_failed_says_nothing_was_filled(no_key: None):
    out = readback(
        language="en-IN",
        failed=[
            {"field": "State", "value": "Andhra Pradesh", "code": "page_unreachable"},
            {"field": "tf_7", "value": "Guntur", "code": "page_unreachable"},
        ],
    )
    assert "I filled" not in out["reply_text"]
    assert "Is that correct" not in out["reply_text"]
    assert out["reply_text"].count("couldn't reach the page") == 2


def test_sensitive_failures_are_never_spoken(no_key: None):
    out = readback(
        language="en-IN",
        failed=[{"field": "txtOtp", "value": "123456", "code": "forbidden"}],
    )
    assert "OTP" not in out["reply_text"] and "123456" not in out["reply_text"]
    assert "txtOtp" not in out["missing_required"]


def test_brain_rejections_are_still_spoken(no_key: None):
    out = readback(
        language="en-IN",
        failed=[{"field": "tf_7", "value": "Guntur", "code": "not_applied"}],
        rejected=[{"field": "State", "value": "Goa", "code": "not_option"}],
    )
    assert "State is not in the list, please say it again." in out["reply_text"]


def test_unknown_code_becomes_not_applied(no_key: None):
    out = readback(language="en-IN", failed=[{"field": "tf_7", "value": "x", "code": "weird"}])
    assert "I couldn't fill District: the page did not accept it." in out["reply_text"]


def test_template_language_makes_no_sarvam_call(fake: FakeSarvam):
    out = readback(language="hi-IN", failed=[{"field": "tf_7", "value": "x", "code": "x"}])
    assert "मैं नहीं भर पाया" in out["reply_text"]
    assert fake.calls == []


def test_tamil_is_translated_with_values_kept(fake: FakeSarvam):
    fake.on(LLM, chat_resp("நிரப்பினேன்: State Andhra Pradesh. மாவட்டம் அமைக்க முடியவில்லை."))
    out = readback(
        language="ta-IN",
        form_state={"State": "Andhra Pradesh"},
        applied=[{"field": "State", "op": "set", "value": "Andhra Pradesh"}],
        failed=[{"field": "tf_7", "value": "Guntur", "code": "option_unavailable"}],
    )
    assert out["language"] == "ta-IN"
    assert out["reply_source"] == "template+llm"
    assert out["reply_text"].startswith("நிரப்பினேன்")
    prompt = fake.bodies(LLM)[0]["messages"]
    assert "Tamil" in prompt[0]["content"]
    assert "Andhra Pradesh" in prompt[1]["content"]


def test_tamil_without_key_is_english_not_an_error(no_key: None):
    out = readback(language="ta-IN", failed=[{"field": "tf_7", "value": "x", "code": "x"}])
    assert "I couldn't fill" in out["reply_text"]
    assert out["language"] == "ta-IN"


def test_malformed_items_are_422():
    r = client.post("/api/readback", json={"language": "en-IN", "failed": [{"value": "x"}]})
    assert r.status_code == 422
    r = client.post("/api/readback", json={"language": "en-IN", "applied": "nope"})
    assert r.status_code == 422
