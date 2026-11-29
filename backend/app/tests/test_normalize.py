import pytest

from app.forms import cpgrams
from app.parse import normalize as N
from app.parse.validate import match_option, validate_actions


@pytest.mark.parametrize(
    "spoken,digits",
    [
        ("five zero six zero zero one", "506001"),
        ("nau aath chaar aath", "9848"),
        ("नौ आठ चार आठ", "9848"),
        ("తొమ్మిది ఎనిమిది నాలుగు ఎనిమిది", "9848"),
        ("double five", "55"),
        ("triple seven 2", "7772"),
        (" డబుల్ సున్నా", "00"),
        ("98480 12345", "9848012345"),
        ("५०६००१", "506001"),
        ("౫౦౬౦౦౧", "506001"),
        ("50-60-01", "506001"),
    ],
)
def test_spoken_digits(spoken, digits):
    assert N.spoken_digits(spoken) == digits


@pytest.mark.parametrize(
    "raw,mobile",
    [
        ("+91 98480 12345", "9848012345"),
        ("09848012345", "9848012345"),
        ("9848012345", "9848012345"),
    ],
)
def test_normalize_mobile(raw, mobile):
    assert N.normalize_mobile(raw) == mobile


@pytest.mark.parametrize(
    "spoken,email",
    [
        ("ramesh.kumar@example.com.", "ramesh.kumar@example.com"),
        ("Ramesh dot Kumar at the rate gmail dot com", "ramesh.kumar@gmail.com"),
        ("ramesh at gmail dot com", "ramesh@gmail.com"),
        ("ramesh underscore k at the rate yahoo dot co dot in", "ramesh_k@yahoo.co.in"),
        ("रमेश डॉट कुमार एट द रेट जीमेल डॉट कॉम", "ramesh.kumar@gmail.com"),
        ("ramesh డాట్ kumar ఎట్ ద రేట్ gmail డాట్ com", "ramesh.kumar@gmail.com"),
    ],
)
def test_normalize_email(spoken, email):
    assert N.normalize_email(spoken) == email
    assert N.EMAIL_RE.match(email)


def test_translit_names():
    assert N.normalize_name("రమేష్ కుమార్") == "Ramesh Kumar"
    assert N.normalize_name("रमेश कुमार") == "Ramesh Kumar"
    assert N.normalize_name("ramesh  KUMAR") == "Ramesh Kumar"


def test_address_keeps_house_number():
    assert N.normalize_address("12-4-88 కాజీపేట") == "12-4-88 Kazipet"
    assert N.normalize_address("12-4-88 kazipet") == "12-4-88 Kazipet"


@pytest.mark.parametrize(
    "spoken,expected",
    [
        ("Hanamkonda", "Hanamkonda"),
        ("hanumakonda", "Hanamkonda"),
        ("హన్మకొండ", "Hanamkonda"),
        ("వరంగల్", "Warangal"),
        ("varangal", "Warangal"),
        ("Rangareddy", "Ranga Reddy"),
        ("ranga reddy district", "Ranga Reddy"),
        ("medchal malkajgiri", "Medchal-Malkajgiri"),
        ("Karimnagar", "Karimnagar"),
    ],
)
def test_district_fuzzy(spoken, expected):
    assert match_option(spoken, cpgrams.districts("Telangana")) == expected


def test_district_no_match():
    assert match_option("Mumbai", cpgrams.districts("Telangana")) is None


def test_state_fuzzy():
    assert match_option("తెలంగాణ", cpgrams.states()) == "Telangana"
    assert match_option("andra pradesh", cpgrams.states()) == "Andhra Pradesh"


@pytest.mark.parametrize(
    "field,value,code",
    [
        ("pincode", "50600", "digits6"),
        ("pincode", "050600", "pin_zero"),
        ("mobile", "12345", "mobile10"),
        ("mobile", "5848012345", "mobile10"),
        ("email", "ramesh at", "email_invalid"),
        ("captcha", "ABC123", "captcha"),
        ("district", "Hanamkonda", "state_first"),
    ],
)
def test_validation_rejects(field, value, code):
    res = validate_actions([{"field": field, "op": "set", "value": value}], {})
    assert not res.actions
    assert res.rejected[0]["code"] == code


def test_district_uses_state_from_same_turn():
    res = validate_actions(
        [
            {"field": "district", "op": "set", "value": "hanumakonda"},
            {"field": "state", "op": "set", "value": "telangana"},
        ]
    )
    assert [(a["field"], a["value"]) for a in res.actions] == [
        ("state", "Telangana"),
        ("district", "Hanamkonda"),
    ]
