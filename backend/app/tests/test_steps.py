"""/api/stt, /api/brain, /api/tts — Sarvam mocked at the HTTP layer (no network)."""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app import readback
from app.config import get_settings
from app.main import app
from app.tests.sarvam_fakes import FAKE_KEY, FILL_JSON, WAV_B64, FakeSarvam, chat_resp, page, tts_ok

client = TestClient(app)
AUDIO = {"audio": ("speech.webm", b"\x1aE\xdf\xa3fake-webm", "audio/webm")}
HINGLISH = (
    "Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, "
    "district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, "
    "email ramesh.kumar@example.com."
)
BRAIN_KEYS = {
    "transcript",
    "intent",
    "actions",
    "rejected",
    "reply_text",
    "reply_source",
    "language",
    "missing_required",
    "engine",
    "model",
    "timings_ms",
    "notes",
}


@pytest.fixture
def no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "sarvam_api_key", None)


def brain(**body: Any) -> dict[str, Any]:
    body.setdefault("page_context", page())
    r = client.post("/api/brain", json=body)
    assert r.status_code == 200, r.text
    assert FAKE_KEY not in r.text
    out = r.json()
    assert set(out) == BRAIN_KEYS
    return out


def values(out: dict[str, Any]) -> dict[str, str]:
    return {a["field"]: a["value"] for a in out["actions"]}


# ------------------------------------------------------------------ /api/stt


def test_stt_no_key_503(no_key: None):
    r = client.post("/api/stt", files=AUDIO)
    assert r.status_code == 503
    assert r.json() == {"error": "sarvam_key_not_set"}


def test_stt_ok_auto_detect(fake: FakeSarvam):
    fake.on(
        "/speech-to-text",
        httpx.Response(200, json={"transcript": "నా పేరు రమేష్", "language_code": "te-IN"}),
    )
    r = client.post("/api/stt", files=AUDIO, data={"language": "auto", "state": "Telangana"})
    assert r.status_code == 200
    out = r.json()
    assert out["transcript"] == "నా పేరు రమేష్"
    assert out["language"] == "te-IN"
    assert "stt" in out["timings_ms"]
    assert FAKE_KEY not in r.text
    raw = fake.calls[0].content.decode("utf-8", "ignore")
    assert "saaras:v4" in raw and "codemix" in raw and "unknown" in raw
    assert "Hanamkonda" in raw  # keyterms include the chosen state's districts
    assert fake.calls[0].headers["api-subscription-key"] == FAKE_KEY


def test_stt_strips_mime_parameters(fake: FakeSarvam):
    fake.on(
        "/speech-to-text", httpx.Response(200, json={"transcript": "x", "language_code": "hi-IN"})
    )
    files = {"audio": ("speech.webm", b"fake", "audio/webm;codecs=opus")}
    assert client.post("/api/stt", files=files).status_code == 200
    raw = fake.calls[0].content.decode("utf-8", "ignore")
    assert "Content-Type: audio/webm\r\n" in raw and "codecs" not in raw


def test_stt_wav_upload_passes_through(fake: FakeSarvam):
    fake.on(
        "/speech-to-text", httpx.Response(200, json={"transcript": "x", "language_code": "hi-IN"})
    )
    files = {"audio": ("speech.wav", b"RIFF....WAVE", "audio/wav")}
    assert client.post("/api/stt", files=files).status_code == 200
    assert "Content-Type: audio/wav" in fake.calls[0].content.decode("utf-8", "ignore")


def test_stt_language_hint_is_sent(fake: FakeSarvam):
    fake.on(
        "/speech-to-text", httpx.Response(200, json={"transcript": "x", "language_code": "hi-IN"})
    )
    out = client.post("/api/stt", files=AUDIO, data={"language": "te-IN"}).json()
    assert out["language"] == "te-IN"
    assert "te-IN" in fake.calls[0].content.decode("utf-8", "ignore")


def test_stt_sarvam_failure_502(fake: FakeSarvam):
    fake.on("/speech-to-text", httpx.Response(401, json={"error": "invalid key"}))
    r = client.post("/api/stt", files=AUDIO)
    assert r.status_code == 502
    assert "check your key" in r.json()["error"]
    assert FAKE_KEY not in r.text


def test_stt_empty_audio_422(fake: FakeSarvam):
    r = client.post("/api/stt", files={"audio": ("a.webm", b"", "audio/webm")})
    assert r.status_code == 422


# ------------------------------------------------------------------ /api/brain — no key


def test_brain_no_key_uses_rules(no_key: None):
    out = brain(transcript=HINGLISH, language="hi-IN", form_state={"country": "India"})
    assert out["engine"] == "demo-rules" and out["model"] == "rule_parser"
    assert out["intent"] == "fill"
    assert values(out)["district"] == "Hanamkonda"
    assert values(out)["mobile"] == "9848012345"
    assert out["reply_source"] == "template"
    assert out["reply_text"].startswith("मैंने भरा")
    assert out["missing_required"] == []


def test_brain_no_key_question_needs_key(no_key: None):
    out = brain(transcript="What documents do I need?", language="en-IN")
    assert out["intent"] == "question"
    assert "Sarvam key" in out["reply_text"]


def test_brain_no_key_nothing_heard_is_clarify(no_key: None):
    out = brain(transcript="umm", language="en-IN")
    assert out["intent"] == "clarify"
    assert out["actions"] == []


def test_confirmation_does_not_fill_again(no_key: None):
    page = {
        "url": "https://example.gov.in/form",
        "title": "Form",
        "text": "",
        "fields": [
            {
                "key": "tf_0",
                "label": "Mobile Number",
                "type": "text",
                "required": True,
                "value": "8341554400",
            }
        ],
    }
    for said in (
        "हां सही है",
        "हां सही है आपने जो बोला वह सही है वह मेरा फोन नंबर है",
    ):
        out = brain(
            transcript=said,
            language="hi-IN",
            page_context=page,
            form_state={"tf_0": "8341554400"},
        )
        assert out["intent"] == "ack", said
        assert out["actions"] == []
        assert "ठीक है" in out["reply_text"]
        assert "और कुछ बताना हो" in out["reply_text"]
        assert "tf" not in out["reply_text"].lower()


def test_confirmation_asks_for_the_next_empty_field(no_key: None):
    page = {
        "url": "https://example.gov.in/form",
        "title": "Form",
        "text": "",
        "fields": [
            {
                "key": "tf_0",
                "label": "Mobile Number",
                "type": "text",
                "required": True,
                "value": "8341554400",
            },
            {"key": "tf_1", "label": "Name", "type": "text", "required": True, "value": ""},
        ],
    }
    out = brain(
        transcript="हां सही है",
        language="hi-IN",
        page_context=page,
        form_state={"tf_0": "8341554400"},
    )
    assert out["actions"] == []
    assert "अब Name बताइए" in out["reply_text"]
    assert out["missing_required"] == ["tf_1"]


def test_readback_says_label_and_spaces_digits():
    text = readback.turn_text(
        "hi-IN",
        "fill",
        [{"field": "tf_0", "op": "set", "value": "8341554400"}],
        [],
        {"tf_0": "8341554400"},
        [],
        labels={"tf_0": "Mobile Number"},
    )
    assert "Mobile Number" in text
    assert "tf" not in text.lower()
    assert "8 3 4 1 5 5 4 4 0 0" in text


def test_readback_generated_key_without_label_is_not_spoken():
    text = readback.turn_text(
        "hi-IN",
        "fill",
        [{"field": "tf_0", "op": "set", "value": "8341554400"}],
        [],
        {"tf_0": "8341554400"},
        [],
    )
    assert "tf" not in text.lower()
    assert "नंबर" in text
    assert "8 3 4 1 5 5 4 4 0 0" in text


# ------------------------------------------------------------------ /api/brain — with key


def test_brain_fill_one_llm_call(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp(FILL_JSON))
    out = brain(transcript=HINGLISH, language="auto")
    assert out["engine"] == "sarvam" and out["model"] == "sarvam-105b"
    assert out["intent"] == "fill"
    assert out["language"] == "hi-IN"
    assert values(out)["district"] == "Hanamkonda"  # alias fixed by the validator
    assert values(out)["pincode"] == "506001"
    assert out["reply_source"] == "template"
    assert len(fake.calls) == 1  # one call: intent + content together, no TTS here
    body = fake.bodies("/v1/chat/completions")[0]
    assert body["reasoning_effort"] is None


def test_brain_correction_uses_form_state(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "correct", "actions": [{"field": "district", "value": "Hanamkonda"}]}),
    )
    out = brain(
        transcript="District Warangal nahi, Hanamkonda",
        language="hi-IN",
        form_state={"state": "Telangana", "district": "Warangal"},
    )
    assert out["intent"] == "correct"
    assert out["actions"] == [{"field": "district", "op": "set", "value": "Hanamkonda"}]
    prompt = fake.bodies("/v1/chat/completions")[0]["messages"][1]["content"]
    assert 'current value: "Warangal"' in prompt


def test_brain_clear_is_a_correction(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "clear", "actions": [{"field": "email", "op": "clear"}]}),
    )
    out = brain(transcript="clear email", language="en-IN", form_state={"email": "a@b.co"})
    assert out["intent"] == "correct"
    assert out["actions"] == [{"field": "email", "op": "clear", "value": ""}]
    assert "cleared" in out["reply_text"]


def test_brain_question_uses_llm_reply(fake: FakeSarvam):
    reply = "లేదు, ఫిర్యాదు చేయడానికి ప్రభుత్వం ఫీజు తీసుకోదు."
    fake.on(
        "/v1/chat/completions", chat_resp({"intent": "question", "actions": [], "reply": reply})
    )
    out = brain(transcript="ఫీజు ఉందా?", language="auto")
    assert out["intent"] == "question"
    assert out["reply_text"] == reply and out["reply_source"] == "llm"
    assert out["language"] == "te-IN"


def test_brain_question_without_reply_says_dont_know(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp({"intent": "question", "actions": []}))
    out = brain(transcript="ఏ డాక్యుమెంట్లు కావాలి?", language="te-IN")
    assert out["reply_text"] == "ఈ పేజీ నుంచి నాకు దీని జవాబు తెలియదు."


def test_brain_old_answer_intent_maps_to_question(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions", chat_resp({"intent": "answer", "actions": [], "reply": "No fee."})
    )
    out = brain(transcript="is there a fee?", language="en-IN")
    assert out["intent"] == "question" and out["reply_text"] == "No fee."


def test_brain_clarify(fake: FakeSarvam):
    q = "Which number — mobile or landline?"
    fake.on("/v1/chat/completions", chat_resp({"intent": "clarify", "actions": [], "reply": q}))
    out = brain(transcript="put my number", language="en-IN")
    assert out["intent"] == "clarify" and out["reply_text"] == q


def test_brain_rejected_only_reads_back_reason(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "fill", "actions": [{"field": "pincode", "value": "50600"}]}),
    )
    out = brain(transcript="pincode 50600", language="en-IN")
    assert out["intent"] == "fill"
    assert out["actions"] == [] and out["rejected"][0]["code"] == "digits6"
    assert "6 digits" in out["reply_text"]


def test_brain_bad_json_twice_falls_back_to_rules(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp("Sure!"), chat_resp("still not json"))
    out = brain(transcript="pincode 506001, mobile 9848012345", language="en-IN")
    assert out["engine"] == "sarvam-fallback-rules" and out["model"] == "rule_parser"
    assert values(out) == {"pincode": "506001", "mobile": "9848012345"}
    assert len(fake.bodies("/v1/chat/completions")) == 2


def test_brain_llm_error_falls_back_to_rules(fake: FakeSarvam):
    fake.on("/v1/chat/completions", httpx.Response(503, text="overloaded"))
    out = brain(transcript="pincode 506001", language="en-IN")
    assert out["engine"] == "sarvam-fallback-rules"
    assert values(out) == {"pincode": "506001"}


def test_brain_never_accepts_or_returns_secrets(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp(
            {
                "intent": "fill",
                "actions": [
                    {"field": "captcha", "value": "AB12CD"},
                    {"field": "otp", "value": "123456"},
                    {"field": "password", "value": "hunter2"},
                    {"field": "pincode", "value": "506001"},
                ],
            }
        ),
    )
    ctx = page()
    ctx["fields"] += [
        {"key": "otp", "label": "Enter OTP", "type": "text", "value": "654321"},
        {"key": "password", "label": "Password", "type": "password", "value": "s3cret"},
        {"key": "captcha", "label": "Security Code", "type": "captcha", "value": "ZZ99"},
    ]
    out = brain(
        transcript="pincode 506001",
        language="en-IN",
        page_context=ctx,
        form_state={"captcha": "ZZ99", "otp": "654321", "password": "s3cret"},
    )
    assert values(out) == {"pincode": "506001"}
    prompt = fake.bodies("/v1/chat/completions")[0]["messages"][1]["content"]
    for secret in ("654321", "s3cret", "ZZ99"):
        assert secret not in prompt
        assert secret not in json.dumps(out)


def test_brain_keeps_only_last_three_turns(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp({"intent": "help", "actions": []}))
    history = [{"user": f"turn{i}", "reply": f"reply{i}"} for i in range(6)]
    out = brain(transcript="help", language="en-IN", history=history)
    assert out["intent"] == "help"
    prompt = fake.bodies("/v1/chat/completions")[0]["messages"][1]["content"]
    assert "turn5" in prompt and "turn3" in prompt and "turn2" not in prompt


# ------------------------------------------------------------------ /api/tts


def test_tts_no_key_503(no_key: None):
    r = client.post("/api/tts", json={"text": "hello", "language": "en-IN"})
    assert r.status_code == 503 and r.json() == {"error": "sarvam_key_not_set"}


def test_tts_ok(fake: FakeSarvam):
    fake.on("/text-to-speech", tts_ok())
    r = client.post("/api/tts", json={"text": "నేను నింపాను", "language": "te-IN"})
    out = r.json()
    assert out["audio_b64"] == WAV_B64 and out["model"] == "bulbul:v4-flash"
    assert "tts" in out["timings_ms"]
    body = fake.bodies("/text-to-speech")[0]
    assert body["text"] == "నేను నింపాను" and body["language_code"] == "te-IN"


def test_tts_falls_back_to_v3(fake: FakeSarvam):
    fake.on("/text-to-speech", httpx.Response(400, json={"error": "bad speaker"}), tts_ok())
    out = client.post("/api/tts", json={"text": "hi", "language": "hi-IN"}).json()
    assert out["model"] == "bulbul:v3"
    assert fake.bodies("/text-to-speech")[1]["speaker"] == "shubh"


def test_tts_both_fail_502(fake: FakeSarvam):
    fake.on("/text-to-speech", httpx.Response(400, json={"error": "bad"}))
    r = client.post("/api/tts", json={"text": "hi", "language": "en-IN"})
    assert r.status_code == 502 and "TTS" in r.json()["error"]


def test_tts_unsupported_language_reads_in_english(fake: FakeSarvam):
    fake.on("/text-to-speech", tts_ok())
    out = client.post("/api/tts", json={"text": "hi", "language": "xx-YY"}).json()
    assert out["language"] == "en-IN"


def test_tts_empty_text_422(fake: FakeSarvam):
    assert client.post("/api/tts", json={"text": "", "language": "en-IN"}).status_code == 422
