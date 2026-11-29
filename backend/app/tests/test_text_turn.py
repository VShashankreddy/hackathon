import pytest
from fastapi.testclient import TestClient

from app.main import app

client = TestClient(app)

TELUGU = (
    "నా పేరు రమేష్ కుమార్, జెండర్ మేల్, అడ్రస్ 12-4-88 కాజీపేట, స్టేట్ తెలంగాణ, "
    "డిస్ట్రిక్ట్ వరంగల్... కాదు హన్మకొండ, పిన్ కోడ్ 506001, మొబైల్ నంబర్ 9848012345, "
    "ఈమెయిల్ ramesh.kumar@example.com."
)
HINDI = (
    "Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, "
    "district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, "
    "email ramesh.kumar@example.com."
)
EXPECTED = {
    "name": "Ramesh Kumar",
    "gender": "Male",
    "address": "12-4-88 Kazipet",
    "state": "Telangana",
    "district": "Hanamkonda",
    "pincode": "506001",
    "mobile": "9848012345",
    "email": "ramesh.kumar@example.com",
}


@pytest.mark.parametrize("lang,text", [("te-IN", TELUGU), ("hi-IN", HINDI)])
def test_demo_utterances_fill_expected_values(lang, text):
    r = client.post(
        "/api/voice/text-turn",
        json={"transcript": text, "language": lang, "form_state": {"country": "India"}},
    )
    assert r.status_code == 200
    body = r.json()
    assert body["engine"] == "demo-rules"
    assert body["intent"] == "fill"
    assert {a["field"]: a["value"] for a in body["actions"]} == EXPECTED
    order = [a["field"] for a in body["actions"]]
    assert order.index("state") < order.index("district")
    assert body["rejected"] == []
    assert body["missing_required"] == []
    assert "5 0 6 0 0 1" in body["readback_text"]
    assert body["readback_audio_b64"] is None
    assert set(body["timings_ms"]) >= {"stt", "llm", "tts", "total"}


def test_rejection_is_read_back():
    r = client.post(
        "/api/voice/text-turn",
        json={"transcript": "pincode 50600", "language": "en-IN", "form_state": {}},
    )
    body = r.json()
    assert body["actions"] == []
    assert body["rejected"][0]["field"] == "pincode"
    assert "6 digits" in body["readback_text"]


def test_captcha_never_filled():
    r = client.post(
        "/api/voice/text-turn",
        json={"transcript": "security code ABC123", "language": "en-IN", "form_state": {}},
    )
    assert all(a["field"] != "captcha" for a in r.json()["actions"])
