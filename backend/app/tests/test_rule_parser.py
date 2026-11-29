import pytest

from app.parse import rule_parser
from app.parse.validate import validate_actions


def fields(text, state=None):
    raw = rule_parser.parse(text, state or {})
    res = validate_actions(raw["actions"], state or {})
    return raw["intent"], {a["field"]: a["value"] for a in res.actions}


@pytest.mark.parametrize(
    "text,expected",
    [
        ("district Warangal nahi Hanamkonda", "Hanamkonda"),
        ("district Warangal, sorry, I mean Hanamkonda", "Hanamkonda"),
        ("డిస్ట్రిక్ట్ వరంగల్... కాదు హన్మకొండ", "Hanamkonda"),
        ("जिला वारंगल नहीं हनमकोंडा", "Hanamkonda"),
        ("district Hanamkonda", "Hanamkonda"),
    ],
)
def test_self_correction(text, expected):
    _, f = fields(text, {"state": "Telangana"})
    assert f["district"] == expected


def test_correction_turn_changes_only_that_field():
    state = {"name": "Ramesh Kumar", "state": "Telangana", "district": "Warangal"}
    intent, f = fields("District Warangal nahi, Hanamkonda", state)
    assert intent == "correct"
    assert f == {"district": "Hanamkonda"}


def test_telugu_pincode_correction():
    intent, f = fields("పిన్ కోడ్ తప్పు, 506002", {"pincode": "506001"})
    assert intent == "correct"
    assert f == {"pincode": "506002"}


@pytest.mark.parametrize(
    "text,gender",
    [
        ("gender female", "Female"),
        ("జెండర్ మేల్", "Male"),
        ("జెండర్ ఫిమేల్", "Female"),
        ("लिंग महिला", "Female"),
        ("gender transgender", "Transgender"),
    ],
)
def test_gender_words(text, gender):
    _, f = fields(text)
    assert f["gender"] == gender


def test_gender_without_keyword_not_in_name():
    _, f = fields("name Priya Sharma, female, mobile 9876543210")
    assert f == {"name": "Priya Sharma", "gender": "Female", "mobile": "9876543210"}


@pytest.mark.parametrize(
    "text,intent",
    [
        ("review", "review"),
        ("రివ్యూ", "review"),
        ("check karo", "review"),
        ("read back", "readback"),
        ("help", "help"),
        ("blah blah", "unknown"),
    ],
)
def test_intents(text, intent):
    assert rule_parser.parse(text)["intent"] == intent


def test_clear_field():
    out = rule_parser.parse("clear email")
    assert out == {"intent": "clear", "actions": [{"field": "email", "op": "clear"}]}
