"""/api/assist/turn with Sarvam mocked at the HTTP layer (no network)."""

from __future__ import annotations

import base64
import json
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient
from pydantic import SecretStr

from app import assist
from app.config import get_settings
from app.forms import cpgrams
from app.main import app
from app.sarvam import client as sarvam_client

FAKE_KEY = "test-key-should-never-leak"
WAV_B64 = base64.b64encode(b"RIFF....WAVEfake").decode()

FILL_JSON = {
    "intent": "fill",
    "actions": [
        {"field": "name", "op": "set", "value": "Ramesh Kumar"},
        {"field": "gender", "op": "set", "value": "Male"},
        {"field": "state", "op": "set", "value": "Telangana"},
        {"field": "district", "op": "set", "value": "hanumakonda"},
        {"field": "pincode", "op": "set", "value": 506001},
        {"field": "mobile", "op": "set", "value": "+91 98480 12345"},
    ],
    "reply": None,
}


def page(**values: str) -> dict[str, Any]:
    fields = []
    for f in cpgrams.FIELDS:
        fields.append(
            {
                "key": f["id"],
                "label": f["label"],
                "type": f["type"],
                "required": f["required"],
                "options": f.get("options") or (cpgrams.states() if f["id"] == "state" else []),
                "value": values.get(f["id"], "India" if f["id"] == "country" else ""),
            }
        )
    return {
        "url": "http://localhost:5173/",
        "title": "CPGRAMS Registration",
        "text": "Mobile number is used to send an OTP. Aadhaar 1234 5678 9012 is not needed.",
        "fields": fields,
    }


class FakeSarvam:
    """Routes requests by path; each route is a list of responses used in order."""

    def __init__(self) -> None:
        self.routes: dict[str, list[httpx.Response]] = {}
        self.calls: list[httpx.Request] = []

    def on(self, path: str, *responses: httpx.Response) -> FakeSarvam:
        self.routes[path] = list(responses)
        return self

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        queue = self.routes.get(request.url.path)
        if not queue:
            return httpx.Response(404, json={"error": f"no fake for {request.url.path}"})
        return queue.pop(0) if len(queue) > 1 else queue[0]

    def bodies(self, path: str) -> list[dict[str, Any]]:
        return [json.loads(r.content) for r in self.calls if r.url.path == path]


def chat_resp(content: Any) -> httpx.Response:
    text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
    return httpx.Response(
        200,
        json={
            "choices": [
                {"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}
            ]
        },
    )


def tts_ok() -> httpx.Response:
    return httpx.Response(200, json={"request_id": "r", "audios": [WAV_B64]})


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> FakeSarvam:
    f = FakeSarvam()
    monkeypatch.setattr(get_settings(), "sarvam_api_key", SecretStr(FAKE_KEY))
    monkeypatch.setattr(
        sarvam_client,
        "get_client",
        lambda: httpx.AsyncClient(
            base_url=sarvam_client.BASE_URL, transport=httpx.MockTransport(f.handler)
        ),
    )

    async def no_sleep(_s: float) -> None:
        return None

    monkeypatch.setattr(sarvam_client.asyncio, "sleep", no_sleep)
    return f


client = TestClient(app)


def turn(**data: Any) -> dict[str, Any]:
    files = data.pop("files", None)
    form = {k: (json.dumps(v) if isinstance(v, dict | list) else v) for k, v in data.items()}
    r = client.post("/api/assist/turn", data=form, files=files)
    assert r.status_code == 200, r.text
    assert FAKE_KEY not in r.text
    return r.json()


def test_no_key_returns_503(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(get_settings(), "sarvam_api_key", None)
    r = client.post("/api/assist/turn", data={"transcript": "hello"})
    assert r.status_code == 503


def test_typed_fill_validates_llm_values(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp("```json\n" + json.dumps(FILL_JSON) + "\n```"))
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="Mera naam Ramesh Kumar hai ...", language="auto", page=page())
    got = {a["field"]: a["value"] for a in out["actions"]}
    assert got == {
        "name": "Ramesh Kumar",
        "gender": "Male",
        "state": "Telangana",
        "district": "Hanamkonda",  # alias resolved by the validator
        "pincode": "506001",  # number → string
        "mobile": "9848012345",  # +91 stripped
    }
    assert out["intent"] == "fill"
    assert out["engine"] == "sarvam"
    assert out["reply_language"] == "hi-IN"  # guessed from Hinglish words
    assert out["reply_source"] == "template"
    assert "5 0 6 0 0 1" in out["reply_text"]
    assert out["reply_audio_b64"] == WAV_B64
    assert out["tts_model"] == "bulbul:v4-flash"


def test_llm_request_shape_thinking_off_and_masked(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp(FILL_JSON)).on("/text-to-speech", tts_ok())
    turn(
        transcript="name Ramesh",
        language="en-IN",
        page=page(),
        history=[{"user": "hi", "reply": "hello"}],
    )
    req = fake.calls[0]
    assert req.headers["api-subscription-key"] == FAKE_KEY
    body = fake.bodies("/v1/chat/completions")[0]
    assert body["model"] == "sarvam-105b"
    assert body["reasoning_effort"] is None
    assert body["n"] == 1
    prompt = body["messages"][1]["content"]
    assert "1234 5678 9012" not in prompt and "[number hidden]" in prompt
    assert "captcha" not in prompt.lower().split("fields:")[1].split("recent turns")[0]
    assert "User: hi" in prompt


def test_audio_turn_uses_stt_language(fake: FakeSarvam):
    fake.on(
        "/speech-to-text",
        httpx.Response(200, json={"transcript": "నా పేరు రమేష్ కుమార్", "language_code": "te-IN"}),
    )
    fake.on(
        "/v1/chat/completions",
        chat_resp(
            {"intent": "fill", "actions": [{"field": "name", "op": "set", "value": "Ramesh Kumar"}]}
        ),
    )
    fake.on("/text-to-speech", tts_ok())
    out = turn(
        language="auto",
        page=page(),
        files={"audio": ("speech.webm", b"\x1aE\xdf\xa3fake-webm", "audio/webm")},
    )
    assert out["transcript"] == "నా పేరు రమేష్ కుమార్"
    assert out["detected_language"] == "te-IN"
    assert out["reply_language"] == "te-IN"
    assert out["reply_text"].startswith("నేను నింపాను")
    stt_req = next(r for r in fake.calls if r.url.path == "/speech-to-text")
    raw = stt_req.content.decode("utf-8", "ignore")
    assert "saaras:v4" in raw and "codemix" in raw and "unknown" in raw and "keyterms" in raw
    tts_body = fake.bodies("/text-to-speech")[0]
    assert tts_body["language_code"] == "te-IN" and tts_body["text"]


def test_language_override_wins(fake: FakeSarvam):
    fake.on(
        "/speech-to-text",
        httpx.Response(200, json={"transcript": "pincode 506001", "language_code": "en-IN"}),
    )
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "fill", "actions": [{"field": "pincode", "value": "506001"}]}),
    )
    fake.on("/text-to-speech", tts_ok())
    out = turn(language="te-IN", page=page(), files={"audio": ("a.webm", b"x", "audio/webm")})
    assert out["reply_language"] == "te-IN"
    stt_req = next(r for r in fake.calls if r.url.path == "/speech-to-text")
    assert "te-IN" in stt_req.content.decode("utf-8", "ignore")


def test_correction_changes_only_that_field(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "correct", "actions": [{"field": "district", "value": "Hanamkonda"}]}),
    )
    fake.on("/text-to-speech", tts_ok())
    out = turn(
        transcript="District Warangal nahi, Hanamkonda",
        language="hi-IN",
        page=page(state="Telangana", district="Warangal", name="Ramesh Kumar"),
    )
    assert out["intent"] == "correct"
    assert out["actions"] == [{"field": "district", "op": "set", "value": "Hanamkonda"}]


def test_bad_json_twice_falls_back_to_rules(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp("Sure, I filled it."), chat_resp("still no json"))
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="pincode 506001, mobile 9848012345", language="en-IN", page=page())
    assert out["engine"] == "sarvam-fallback-rules"
    assert {a["field"]: a["value"] for a in out["actions"]} == {
        "pincode": "506001",
        "mobile": "9848012345",
    }
    assert len(fake.bodies("/v1/chat/completions")) == 2  # one retry
    retry_msgs = fake.bodies("/v1/chat/completions")[1]["messages"]
    assert "not valid" in retry_msgs[-1]["content"]


def test_llm_retry_succeeds(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp("oops"),
        chat_resp({"intent": "fill", "actions": [{"field": "pincode", "value": "506001"}]}),
    )
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="pincode 506001", language="en-IN", page=page())
    assert out["engine"] == "sarvam"
    assert out["actions"][0]["value"] == "506001"
    assert any("retried once" in n for n in out["notes"])


def test_llm_http_error_falls_back_to_rules(fake: FakeSarvam):
    fake.on("/v1/chat/completions", httpx.Response(500, text="boom"))
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="pincode 506001", language="en-IN", page=page())
    assert out["engine"] == "sarvam-fallback-rules"
    assert out["actions"][0]["value"] == "506001"
    assert len(fake.bodies("/v1/chat/completions")) == 2  # retried once on 5xx


def test_answer_uses_llm_reply(fake: FakeSarvam):
    reply = "మీ మొబైల్ నంబర్‌కు OTP వస్తుంది."
    fake.on("/v1/chat/completions", chat_resp({"intent": "answer", "actions": [], "reply": reply}))
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="మొబైల్ నంబర్ ఎందుకు?", language="auto", page=page())
    assert out["intent"] == "answer"
    assert out["actions"] == []
    assert out["reply_text"] == reply
    assert out["reply_source"] == "llm"
    assert out["reply_language"] == "te-IN"


def test_answer_without_reply_uses_safe_phrase(fake: FakeSarvam):
    fake.on("/v1/chat/completions", chat_resp({"intent": "answer", "actions": []}))
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="what documents do I need?", language="en-IN", page=page())
    assert out["reply_text"] == "Sorry, I can only answer questions about this page."


def test_clarify(fake: FakeSarvam):
    q = "Which number — mobile or landline?"
    fake.on("/v1/chat/completions", chat_resp({"intent": "clarify", "actions": [], "reply": q}))
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="put my number", language="en-IN", page=page())
    assert out["intent"] == "clarify" and out["reply_text"] == q


def test_captcha_and_unknown_fields_never_filled(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp(
            {
                "intent": "fill",
                "actions": [
                    {"field": "captcha", "value": "AB12CD"},
                    {"field": "aadhaar", "value": "123412341234"},
                    {"field": "pincode", "value": "506001"},
                ],
            }
        ),
    )
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="...", language="en-IN", page=page())
    assert [a["field"] for a in out["actions"]] == ["pincode"]
    assert any(r["field"] == "captcha" for r in out["rejected"])


def test_invalid_value_rejected_and_read_back(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "fill", "actions": [{"field": "pincode", "value": "50600"}]}),
    )
    fake.on("/text-to-speech", tts_ok())
    out = turn(transcript="pincode 50600", language="en-IN", page=page())
    assert out["actions"] == []
    assert out["rejected"][0]["code"] == "digits6"
    assert "6 digits" in out["reply_text"]


def test_stt_failure_short_circuits(fake: FakeSarvam):
    fake.on("/speech-to-text", httpx.Response(401, json={"error": "invalid key"}))
    out = turn(language="hi-IN", page=page(), files={"audio": ("a.webm", b"x", "audio/webm")})
    assert "check your key" in out["error"]
    assert out["reply_text"].startswith("माफ़ कीजिए")
    assert not any(r.url.path.endswith("chat/completions") for r in fake.calls)


def test_tts_falls_back_to_v3(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "fill", "actions": [{"field": "pincode", "value": "506001"}]}),
    )
    fake.on(
        "/text-to-speech",
        httpx.Response(400, json={"error": "speaker not valid"}),
        tts_ok(),
    )
    out = turn(transcript="pincode 506001", language="en-IN", page=page())
    assert out["tts_model"] == "bulbul:v3"
    bodies = fake.bodies("/text-to-speech")
    assert bodies[0]["model"] == "bulbul:v4-flash" and bodies[1]["model"] == "bulbul:v3"
    assert bodies[1]["speaker"] == "shubh"


def test_tts_total_failure_keeps_turn(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "fill", "actions": [{"field": "pincode", "value": "506001"}]}),
    )
    fake.on("/text-to-speech", httpx.Response(400, json={"error": "bad"}))
    out = turn(transcript="pincode 506001", language="en-IN", page=page())
    assert out["actions"][0]["value"] == "506001"
    assert out["reply_audio_b64"] is None
    assert any("browser voice" in n for n in out["notes"])


def test_speak_false_skips_tts(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp({"intent": "fill", "actions": [{"field": "pincode", "value": "506001"}]}),
    )
    out = turn(transcript="pincode 506001", language="en-IN", page=page(), speak="false")
    assert out["reply_audio_b64"] is None
    assert not any(r.url.path == "/text-to-speech" for r in fake.calls)


def test_needs_audio_or_transcript(fake: FakeSarvam):
    r = client.post("/api/assist/turn", data={"language": "en-IN"})
    assert r.status_code == 422


@pytest.mark.parametrize(
    "text,lang",
    [
        ("నా పేరు రమేష్", "te-IN"),
        ("मेरा नाम रमेश", "hi-IN"),
        ("Mera naam Ramesh hai", "hi-IN"),
        ("my name is Ramesh", "en-IN"),
        ("என் பெயர்", "ta-IN"),
    ],
)
def test_guess_language(text: str, lang: str):
    assert assist.guess_language(text) == lang


def test_mask_text():
    t = assist.mask_text("Aadhaar 1234 5678 9012, mobile +91 98480 12345, pin 506001")
    assert "1234 5678 9012" not in t and "98480 12345" not in t and "506001" in t


def test_demo_mode_question_mentions_key():
    r = client.post(
        "/api/voice/text-turn",
        json={"transcript": "What documents do I need?", "language": "en-IN", "form_state": {}},
    )
    assert "Sarvam key" in r.json()["readback_text"]
