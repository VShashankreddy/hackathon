"""Any-language replies: templates outside te/hi/en are translated, values kept exact."""

from __future__ import annotations

import asyncio
from typing import Any

import httpx
import pytest
from fastapi.testclient import TestClient

from app import services
from app.config import get_settings
from app.main import app
from app.parse.brain import LANG_NAMES
from app.tests.sarvam_fakes import FakeSarvam, chat_resp, page

client = TestClient(app)
LLM = "/v1/chat/completions"
OTHER_LANGS = sorted(set(LANG_NAMES) - services.TEMPLATE_LANGS)


@pytest.fixture
def no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "sarvam_api_key", None)


def run(coro: Any) -> Any:
    return asyncio.run(coro)


def test_eight_languages_need_translation():
    assert len(OTHER_LANGS) == 8
    assert services.TEMPLATE_LANGS | set(OTHER_LANGS) == set(LANG_NAMES)


@pytest.mark.parametrize("lang", ["te-IN", "hi-IN", "en-IN"])
def test_template_languages_unchanged_no_call(fake: FakeSarvam, lang: str):
    out, translated, notes = run(services.localize("I filled: name Ravi.", lang, ["Ravi"]))
    assert out == "I filled: name Ravi." and not translated and not notes
    assert fake.calls == []


@pytest.mark.parametrize("lang", OTHER_LANGS)
def test_other_languages_are_translated(fake: FakeSarvam, lang: str):
    fake.on(LLM, chat_resp("<translated> Ravi Kumar 9 8 4 8 0 1 2 3 4 5"))
    out, translated, notes = run(
        services.localize(
            "I filled: name Ravi Kumar, mobile 9 8 4 8 0 1 2 3 4 5.",
            lang,
            ["Ravi Kumar", "9848012345"],
        )
    )
    assert translated and out.startswith("<translated>") and not notes
    body = fake.bodies(LLM)[0]
    assert LANG_NAMES[lang] in body["messages"][0]["content"]
    assert "Ravi Kumar" in body["messages"][1]["content"]


def test_changed_value_falls_back_to_english(fake: FakeSarvam):
    fake.on(LLM, chat_resp("ரவி குமார் 9848012345"))  # name transliterated → not exact
    text = "I filled: name Ravi Kumar."
    out, translated, notes = run(services.localize(text, "ta-IN", ["Ravi Kumar", "9848012345"]))
    assert out == text and not translated
    assert "value changed" in notes[0]


def test_changed_digits_fall_back_to_english(fake: FakeSarvam):
    fake.on(LLM, chat_resp("Ravi 98480 12346"))
    out, translated, _ = run(services.localize("x", "kn-IN", ["Ravi", "9848012345"]))
    assert out == "x" and not translated


def test_llm_error_falls_back_to_english(fake: FakeSarvam):
    fake.on(LLM, httpx.Response(500, json={"error": "boom"}))
    out, translated, notes = run(services.localize("I filled: x.", "ml-IN", []))
    assert out == "I filled: x." and not translated and "English used" in notes[0]


def test_no_key_falls_back_to_english(no_key: None):
    out, translated, notes = run(services.localize("Okay.", "bn-IN", []))
    assert out == "Okay." and not translated and "no Sarvam key" in notes[0]


def test_email_tokens_must_survive(fake: FakeSarvam):
    fake.on(LLM, chat_resp("ராமேஷ் dot kumar at the rate example dot com"))
    _, translated, _ = run(services.localize("x", "ta-IN", ["ramesh.kumar@example.com"]))
    assert not translated  # "ramesh" lost
    fake.on(LLM, chat_resp("மின்னஞ்சல் ramesh dot kumar at the rate example dot com"))
    _, translated, _ = run(services.localize("x", "ta-IN", ["ramesh.kumar@example.com"]))
    assert translated


def test_brain_tamil_fill_reply_is_translated(fake: FakeSarvam):
    """Before: a Tamil fill with reply=null was read back in English."""
    fill = {"intent": "fill", "actions": [{"field": "name", "value": "Ravi Kumar"}], "reply": None}
    fake.on(LLM, chat_resp(fill), chat_resp("நிரப்பினேன்: பெயர் Ravi Kumar. சரியா?"))
    r = client.post(
        "/api/brain",
        json={"transcript": "என் பெயர் ரவி குமார்", "language": "auto", "page_context": page()},
    )
    out = r.json()
    assert out["language"] == "ta-IN"
    assert out["actions"] == [{"field": "name", "op": "set", "value": "Ravi Kumar"}]
    assert out["reply_text"] == "நிரப்பினேன்: பெயர் Ravi Kumar. சரியா?"
    assert out["reply_source"] == "template+llm"
    assert len(fake.bodies(LLM)) == 2  # brain + translation


def test_brain_tamil_ignores_llm_fill_reply(fake: FakeSarvam):
    """The LLM's own fill reply is written before the page is touched; the template wins."""
    fill = {
        "intent": "fill",
        "actions": [{"field": "name", "value": "Ravi Kumar"}],
        "reply": "பெயர் Ravi Kumar, மொபைல் 9999999999 நிரப்பினேன்",  # claims an extra field
    }
    fake.on(LLM, chat_resp(fill), chat_resp("நிரப்பினேன் Ravi Kumar"))
    out = client.post(
        "/api/brain",
        json={"transcript": "பெயர் ரவி குமார்", "language": "ta-IN", "page_context": page()},
    ).json()
    assert "9999999999" not in out["reply_text"]
    assert out["reply_source"] == "template+llm"


def test_brain_telugu_fill_makes_one_call(fake: FakeSarvam):
    fill = {"intent": "fill", "actions": [{"field": "name", "value": "Ravi Kumar"}], "reply": None}
    fake.on(LLM, chat_resp(fill))
    out = client.post(
        "/api/brain",
        json={"transcript": "నా పేరు రవి కుమార్", "language": "auto", "page_context": page()},
    ).json()
    assert out["language"] == "te-IN" and out["reply_source"] == "template"
    assert len(fake.bodies(LLM)) == 1


def test_brain_ack_in_kannada_is_translated(fake: FakeSarvam):
    fake.on(LLM, chat_resp("ಸರಿ. ಮುಂದೆ ಲಿಂಗ ಹೇಳಿ."))
    out = client.post(
        "/api/brain",
        json={
            "transcript": "ok",
            "language": "kn-IN",
            "page_context": page(name="Ravi Kumar"),
            "form_state": {"name": "Ravi Kumar"},
        },
    ).json()
    assert out["intent"] == "ack"
    assert out["reply_text"] == "ಸರಿ. ಮುಂದೆ ಲಿಂಗ ಹೇಳಿ."
    assert out["reply_source"] == "template+llm"


def test_brain_tamil_no_key_stays_english(no_key: None):
    out = client.post(
        "/api/brain",
        json={"transcript": "name Ravi Kumar", "language": "ta-IN", "page_context": page()},
    ).json()
    assert out["language"] == "ta-IN"
    assert out["reply_source"] == "template"
    assert any("no Sarvam key" in n for n in out["notes"])


def test_health_lists_all_languages():
    out = client.get("/api/health").json()
    codes = [lang["code"] for lang in out["languages"]]
    assert sorted(codes) == sorted(LANG_NAMES)
    assert {"code": "ta-IN", "name": "Tamil"} in out["languages"]


# ------------------------------------------------------------------ any-script values


@pytest.mark.parametrize(
    ("spoken", "latin"),
    [
        ("ரவி குமார்", "ravi kumar"),  # Tamil
        ("ರವಿ ಕುಮಾರ್", "ravi kumar"),  # Kannada
        ("രവി കുമാർ", "ravi kumar"),  # Malayalam (chillu ർ)
        ("রবি কুমার", "rabi kumar"),  # Bengali
        ("રવિ કુમાર", "ravi kumar"),  # Gujarati
        ("ਰਵੀ ਕੁਮਾਰ", "ravi kumar"),  # Punjabi
        ("ରବି କୁମାର", "rabi kumar"),  # Odia
        ("రవి కుమార్", "ravi kumar"),  # Telugu
        ("रवि कुमार", "ravi kumar"),  # Hindi / Marathi
    ],
)
def test_every_script_transliterates_to_latin(spoken: str, latin: str):
    from app.parse import normalize as N

    assert N.translit(spoken).lower() == latin


def test_indic_digits_in_every_script():
    from app.parse import normalize as N

    assert N.spoken_digits("௯௮௪௮") == "9848"  # Tamil
    assert N.spoken_digits("೯೮೪೮") == "9848"  # Kannada
    assert N.spoken_digits("৯৮৪৮") == "9848"  # Bengali


def test_tamil_script_name_is_filled_in_latin(fake: FakeSarvam):
    """The LLM sometimes returns the name in the user's script; the form gets Latin."""
    generic = {
        "url": "https://example.gov.in/",
        "title": "Apply",
        "text": "",
        "fields": [{"key": "fullName", "label": "Full name", "type": "text", "required": True}],
    }
    fill = {"intent": "fill", "actions": [{"field": "fullName", "value": "ரவி குமார்"}]}
    fake.on(LLM, chat_resp(fill), chat_resp("நிரப்பினேன்: முழுப் பெயர் Ravi Kumar. சரியா?"))
    out = client.post(
        "/api/brain",
        json={"transcript": "என் பெயர் ரவி குமார்", "language": "auto", "page_context": generic},
    ).json()
    assert out["actions"] == [{"field": "fullName", "op": "set", "value": "Ravi Kumar"}]
    assert out["reply_source"] == "template+llm"
