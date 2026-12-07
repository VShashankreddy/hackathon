"""POST /api/vision and generic-form brain validation. Sarvam is mocked."""

from __future__ import annotations

import base64
import json

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.parse.validate import validate_actions, validate_page_actions
from app.tests.sarvam_fakes import FAKE_KEY, FakeSarvam, chat_resp

client = TestClient(app)
PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=="
)
assert PNG.startswith(b"\x89PNG")


def _post_vision(fake: FakeSarvam | None = None, **data: str):
    files = {"image": ("form.png", PNG, "image/png")}
    return client.post("/api/vision", files=files, data=data)


@pytest.fixture
def no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "sarvam_api_key", None)


def test_vision_no_key_503(no_key: None):
    r = _post_vision()
    assert r.status_code == 503
    assert r.json() == {"error": "sarvam_key_not_set"}


def test_vision_empty_image_422(fake: FakeSarvam):
    r = client.post("/api/vision", files={"image": ("a.png", b"", "image/png")})
    assert r.status_code == 422
    assert fake.calls == []


def test_vision_rejects_gif(fake: FakeSarvam):
    r = client.post("/api/vision", files={"image": ("a.gif", b"GIF89a", "image/gif")})
    assert r.status_code == 422
    assert fake.calls == []


def test_vision_overlays_dom_and_hides_the_key(fake: FakeSarvam):
    model = get_settings().sarvam_vision_model
    path = get_settings().chat_completions_path(model)
    assert path == "/v2/chat/completions"
    fake.on(
        path,
        chat_resp(
            {
                "text": "No fee is charged.",
                "fields": [
                    {
                        "key": "employer",
                        "label": "Name of employer",
                        "type": "text",
                        "notes": "registered company",
                    },
                    {"key": "ghost", "label": "Ignore me", "type": "text"},
                ],
            }
        ),
    )
    dom = {
        "text": "This DOM sentence should not win.",
        "fields": [{"key": "employer", "label": "Employer", "type": "text", "required": True}],
    }
    r = _post_vision(
        fake,
        url="https://example.gov.in/job",
        title="Job application",
        dom=json.dumps(dom),
    )
    assert r.status_code == 200, r.text
    assert FAKE_KEY not in r.text
    out = r.json()
    assert set(out) == {"page_context", "engine", "model", "timings_ms", "notes"}
    assert out["engine"] == "sarvam" and out["model"] == model
    assert isinstance(out["timings_ms"]["vision"], int)
    page = out["page_context"]
    assert page["url"] == "https://example.gov.in/job"
    assert page["title"] == "Job application"
    assert "No fee" in page["text"]
    assert "should not win" not in page["text"]
    assert [f["key"] for f in page["fields"]] == ["employer"]
    field = page["fields"][0]
    assert field["label"] == "Name of employer"
    assert field["notes"] == "registered company"
    assert field["required"] is True
    body = fake.bodies(path)[0]
    assert "reasoning_effort" not in body
    assert body["model"] == model
    assert body["temperature"] == 0.1 and body["max_tokens"] == 2000 and body["n"] == 1
    content = body["messages"][0]["content"]
    assert content[0]["type"] == "text" and "employer" in content[0]["text"]
    assert content[1]["type"] == "image_url"
    assert content[1]["image_url"]["url"].startswith("data:image/png;base64,")
    assert FAKE_KEY not in json.dumps(body)


def test_vision_strips_captcha_and_masks_numbers(fake: FakeSarvam):
    path = "/v2/chat/completions"
    fake.on(
        path,
        chat_resp(
            {
                "text": "Helpline 9848012345. Aadhaar 1234 5678 9012 is not asked.",
                "fields": [
                    {"key": "employer", "label": "Employer", "type": "text"},
                    {"key": "captcha", "label": "Enter the security code", "type": "text"},
                    {"key": "password", "label": "Password", "type": "password"},
                    {"key": "aadhaar", "label": "Aadhaar", "type": "text"},
                ],
            }
        ),
    )
    r = _post_vision(fake)
    assert r.status_code == 200, r.text
    page = r.json()["page_context"]
    assert page["fields"] == [
        {
            "key": "employer",
            "label": "Employer",
            "type": "text",
            "required": False,
            "format": None,
            "options": [],
            "value": "",
            "notes": "",
        }
    ]
    assert "9848012345" not in page["text"]
    assert "1234" not in page["text"]
    assert "[number hidden]" in page["text"]
    assert "captcha" not in json.dumps(page["fields"]).lower()


def test_vision_retries_invalid_json(fake: FakeSarvam):
    path = "/v2/chat/completions"
    fake.on(
        path,
        chat_resp("Sure thing, I see a form."),
        chat_resp(
            {
                "text": "Bring a photo.",
                "fields": [{"key": "photo_id", "label": "Photo id", "type": "text"}],
            }
        ),
    )
    r = _post_vision(fake)
    assert r.status_code == 200, r.text
    out = r.json()
    assert "Bring a photo" in out["page_context"]["text"]
    assert out["page_context"]["fields"][0]["key"] == "photo_id"
    assert any("retried once" in n for n in out["notes"])
    bodies = fake.bodies(path)
    assert len(bodies) == 2
    assert "reasoning_effort" not in bodies[0] and "reasoning_effort" not in bodies[1]
    retry_text = [m["content"] for m in bodies[1]["messages"] if isinstance(m["content"], str)]
    assert any("not valid" in t and "ONLY the JSON" in t for t in retry_text)
    assert isinstance(bodies[1]["messages"][0]["content"], list)


def test_generic_brain_fills_unknown_form(fake: FakeSarvam):
    fake.on(
        "/v1/chat/completions",
        chat_resp(
            {
                "intent": "fill",
                "actions": [
                    {"field": "employer", "op": "set", "value": "Acme Corp"},
                    {"field": "city", "op": "set", "value": "hyderabad"},
                    {"field": "captcha", "op": "set", "value": "AB12"},
                    {"field": "not_on_form", "op": "set", "value": "x"},
                ],
            }
        ),
    )
    r = client.post(
        "/api/brain",
        json={
            "transcript": "employer is Acme Corp and city is Hyderabad",
            "language": "en-IN",
            "page_context": {
                "url": "https://example.gov.in/job",
                "title": "Job application",
                "text": "No fee is charged.",
                "fields": [
                    {"key": "employer", "label": "Employer", "type": "text", "required": True},
                    {
                        "key": "city",
                        "label": "City",
                        "type": "select",
                        "required": True,
                        "options": ["Hyderabad", "Warangal"],
                    },
                ],
            },
        },
    )
    assert r.status_code == 200, r.text
    assert FAKE_KEY not in r.text
    out = r.json()
    assert out["engine"] == "sarvam" and out["intent"] == "fill"
    assert out["missing_required"] == []
    vals = {a["field"]: a["value"] for a in out["actions"]}
    assert vals["employer"] == "Acme Corp"
    assert vals["city"] == "Hyderabad"
    assert "captcha" not in vals
    codes = {item["field"]: item["code"] for item in out["rejected"]}
    assert codes["captcha"] == "captcha"
    assert codes["not_on_form"] == "unknown_field"
    assert codes.get("employer") != "unknown_field"
    system = fake.bodies("/v1/chat/completions")[0]["messages"][0]["content"]
    user = fake.bodies("/v1/chat/completions")[0]["messages"][1]["content"]
    assert "only legal set of keys" in system
    assert "employer" in user and "Hyderabad" in user


def test_cpgrams_ids_match_validate_actions():
    proposed = [
        {"field": "pincode", "op": "set", "value": "50600"},
        {"field": "mobile", "op": "set", "value": "+91 98480 12345"},
        {"field": "gender", "op": "set", "value": "male"},
        {"field": "captcha", "op": "set", "value": "AB12"},
        {"field": "district", "op": "set", "value": "hanumakonda"},
        {"field": "state", "op": "set", "value": "Telangana"},
    ]
    direct = validate_actions(proposed, {})
    via = validate_page_actions(
        proposed,
        {},
        [{"key": "employer", "label": "Employer", "type": "text"}],
        replica=True,
    )
    assert via.actions == direct.actions
    assert via.rejected == direct.rejected


def test_cpgrams_ids_not_on_a_real_page_are_rejected():
    """Off the replica, a CPGRAMS name must map to a field on the page (bug: "district")."""
    out = validate_page_actions(
        [
            {"field": "pincode", "op": "set", "value": "506001"},
            {"field": "captcha", "op": "set", "value": "AB12"},
        ],
        {},
        [{"key": "employer", "label": "Employer", "type": "text"}],
    )
    assert out.actions == []
    assert {r["field"]: r["code"] for r in out.rejected} == {
        "pincode": "unknown_field",
        "captcha": "captcha",
    }


def test_generic_field_rules():
    fields = [
        {"key": "work_email", "label": "Work email", "type": "email"},
        {"key": "alt_mobile", "label": "Mobile number", "type": "text"},
        {"key": "zip", "label": "Pincode", "type": "text"},
        {"key": "email_me", "label": "Email me updates", "type": "checkbox"},
        {"key": "shop", "label": "Shop", "type": "text"},
        {
            "key": "city",
            "label": "City",
            "type": "select",
            "options": ["Hyderabad", "Warangal"],
        },
    ]
    res = validate_page_actions(
        [
            {"field": "work_email", "value": "A@B.com"},
            {"field": "alt_mobile", "value": "+91 98480 12345"},
            {"field": "zip", "value": "506001"},
            {"field": "email_me", "value": " yes "},
            {"field": "shop", "value": "12-4 shop"},
            {"field": "city", "value": "hyderabad"},
            {"field": "shop", "value": "12-4 shop"},
            {"field": "nope", "value": "x"},
            {"field": "secret_otp", "value": "999999"},
        ],
        {},
        fields,
    )
    vals = {a["field"]: a["value"] for a in res.actions}
    assert vals["work_email"] == "a@b.com"
    assert vals["alt_mobile"] == "9848012345"
    assert vals["zip"] == "506001"
    assert vals["email_me"] == "yes"
    assert vals["shop"] == "12-4 shop"
    assert vals["city"] == "Hyderabad"
    codes = {item["field"]: item["code"] for item in res.rejected}
    assert codes["nope"] == "unknown_field"
    assert codes["secret_otp"] == "captcha"

    cleared = validate_page_actions([{"field": "email_me", "op": "clear"}], {}, fields)
    assert cleared.actions == [{"field": "email_me", "op": "clear", "value": ""}]

    bad_pin = validate_page_actions([{"field": "zip", "value": "012345"}], {}, fields)
    assert bad_pin.actions == []
    assert bad_pin.rejected[0]["code"] == "pin_zero"

    missed = validate_page_actions([{"field": "city", "value": "Mumbai"}], {}, fields)
    assert missed.rejected[0]["code"] == "not_option"
