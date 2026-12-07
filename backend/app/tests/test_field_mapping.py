"""Field names from the model / rule parser are mapped to the page's real keys.

Bug (7 Dec 2026): on a page with keys "State"/"District", the model said "district";
it went through the CPGRAMS check, which looks for lowercase "state", and was
rejected with "district needs the state first" although State was filled.
"""

from __future__ import annotations

from typing import Any

import pytest
from fastapi.testclient import TestClient

from app.config import get_settings
from app.main import app
from app.parse.validate import map_field_key, validate_page_actions
from app.tests.sarvam_fakes import FakeSarvam, chat_resp, page

client = TestClient(app)
LLM = "/v1/chat/completions"

AP = ["Guntur", "Krishna", "NTR"]
LIVE_FIELDS: list[dict[str, Any]] = [
    {"key": "Name", "label": "Name *", "type": "text", "required": True},
    {"key": "Address1", "label": "Address", "type": "textarea", "required": True},
    {
        "key": "State",
        "label": "State *",
        "type": "select",
        "required": True,
        "options": ["Andhra Pradesh", "Telangana"],
    },
    {"key": "District", "label": "District *", "type": "select", "required": True, "options": AP},
    {"key": "txtPin", "label": "Pin Code:", "type": "text", "required": True},
]


def live_page(**values: str) -> dict[str, Any]:
    fields = [{**f, "value": values.get(f["key"], "")} for f in LIVE_FIELDS]
    return {
        "url": "https://pgportal.gov.in/Registration",
        "title": "Registration",
        "text": "",
        "fields": fields,
        "form": "page",
    }


@pytest.fixture
def no_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "sarvam_api_key", None)


# ------------------------------------------------------------------ mapping


@pytest.mark.parametrize(
    ("said", "key"),
    [
        ("District", "District"),  # exact
        ("district", "District"),  # case-insensitive
        ("STATE", "State"),
        ("address", "Address1"),  # label
        ("pin code", "txtPin"),  # label, ":" ignored
        ("Pin-Code", "txtPin"),
        ("pincode", "txtPin"),  # rule parser's name, spaces ignored
        ("name *", "Name"),
        ("mobile", None),  # nothing matches → rejected
    ],
)
def test_map_field_key(said: str, key: str | None):
    assert map_field_key(said, LIVE_FIELDS) == key


def test_ambiguous_label_is_not_guessed():
    fields = [{"key": "a", "label": "Address"}, {"key": "b", "label": "Address"}]
    assert map_field_key("address", fields) is None


def test_district_alone_with_state_filled_fills():
    out = validate_page_actions(
        [{"field": "district", "op": "set", "value": "krishna"}],
        {"State": "Andhra Pradesh"},
        LIVE_FIELDS,
    )
    assert out.rejected == []
    assert out.actions == [{"field": "District", "op": "set", "value": "Krishna"}]


def test_lowercase_district_and_address_are_mapped():
    out = validate_page_actions(
        [
            {"field": "address", "op": "set", "value": "Vijayawada"},
            {"field": "district", "op": "set", "value": "Krishna"},
        ],
        {"State": "Andhra Pradesh"},
        LIVE_FIELDS,
    )
    assert out.rejected == []
    assert {a["field"]: a["value"] for a in out.actions} == {
        "Address1": "Vijayawada",
        "District": "Krishna",
    }


def test_state_and_district_in_one_turn_waits_for_the_new_list():
    """District options on the page are still Andhra's; Telangana's load after State is set."""
    out = validate_page_actions(
        [
            {"field": "state", "op": "set", "value": "Telangana"},
            {"field": "district", "op": "set", "value": "Hanumakonda"},
        ],
        {"State": "Andhra Pradesh", "District": "Krishna"},
        LIVE_FIELDS,
    )
    assert out.rejected == []
    assert {a["field"]: a["value"] for a in out.actions} == {
        "State": "Telangana",
        "District": "Hanumakonda",
    }


def test_district_alone_not_in_list_is_still_rejected():
    out = validate_page_actions(
        [{"field": "District", "value": "Warangal"}], {"State": "Andhra Pradesh"}, LIVE_FIELDS
    )
    assert out.actions == [] and out.rejected[0]["code"] == "not_option"


# ------------------------------------------------------------------ /api/brain


def test_brain_district_alone_on_live_page(fake: FakeSarvam):
    fill = {"intent": "fill", "actions": [{"field": "district", "op": "set", "value": "Krishna"}]}
    fake.on(LLM, chat_resp(fill))
    out = client.post(
        "/api/brain",
        json={
            "transcript": "Krishna.",
            "language": "en-IN",
            "page_context": live_page(
                Name="Shashank", Address1="Vijayawada", State="Andhra Pradesh"
            ),
        },
    ).json()
    assert out["rejected"] == []
    assert out["actions"] == [{"field": "District", "op": "set", "value": "Krishna"}]
    assert "state first" not in out["reply_text"]
    assert "District" in out["reply_text"] and "Krishna" in out["reply_text"]
    assert "district" not in out["reply_text"].replace("District", "")  # label, not the raw key


def test_brain_rule_parser_keys_mapped_on_live_page(no_key: None):
    out = client.post(
        "/api/brain",
        json={
            "transcript": "district Krishna",
            "language": "en-IN",
            "page_context": live_page(State="Andhra Pradesh"),
        },
    ).json()
    assert out["engine"] == "demo-rules"
    assert out["actions"] == [{"field": "District", "op": "set", "value": "Krishna"}]


def test_replica_keeps_cpgrams_rules(fake: FakeSarvam):
    """Replica: district still needs the state, and is checked against the CPGRAMS list."""
    replica = {**page(), "form": "cpgrams-replica"}
    fake.on(
        LLM, chat_resp({"intent": "fill", "actions": [{"field": "district", "value": "Krishna"}]})
    )
    out = client.post(
        "/api/brain",
        json={"transcript": "district Krishna", "language": "en-IN", "page_context": replica},
    ).json()
    assert out["actions"] == [] and out["rejected"][0]["code"] == "state_first"

    fake.on(
        LLM,
        chat_resp({"intent": "fill", "actions": [{"field": "district", "value": "hanamkonda"}]}),
    )
    out = client.post(
        "/api/brain",
        json={
            "transcript": "district Hanamkonda",
            "language": "en-IN",
            "page_context": {**page(state="Telangana"), "form": "cpgrams-replica"},
            "form_state": {"state": "Telangana"},
        },
    ).json()
    assert out["actions"] == [{"field": "district", "op": "set", "value": "Hanamkonda"}]


def test_prompt_says_use_exact_keys(fake: FakeSarvam):
    fake.on(LLM, chat_resp({"intent": "fill", "actions": []}))
    client.post(
        "/api/brain",
        json={"transcript": "district Krishna", "language": "en-IN", "page_context": live_page()},
    )
    system = fake.bodies(LLM)[0]["messages"][0]["content"]
    assert "exactly as written" in system
    assert "never the key" in system
