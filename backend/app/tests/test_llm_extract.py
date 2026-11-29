import pytest

from app.parse.llm_mapper import ExtractError, extract_json, parse_mapping


def test_plain_json():
    assert extract_json('{"intent":"fill","actions":[]}') == {"intent": "fill", "actions": []}


def test_fenced_json_with_prose():
    text = (
        "Sure! Here you go:\n```json\n"
        '{"intent": "fill", "actions": [{"field": "name", "op": "set", "value": "Ramesh Kumar"}]}'
        "\n```\nLet me know."
    )
    m = parse_mapping(text)
    assert m.actions[0].value == "Ramesh Kumar"


def test_trailing_comma():
    assert extract_json('{"intent": "review", "actions": [],}')["intent"] == "review"


@pytest.mark.parametrize("bad", ["", "no json here", "{not json}", "[1,2]"])
def test_bad_output_raises(bad):
    with pytest.raises(ExtractError):
        extract_json(bad)


def test_schema_error_raises():
    with pytest.raises(ExtractError):
        parse_mapping('{"intent": "dance", "actions": []}')
