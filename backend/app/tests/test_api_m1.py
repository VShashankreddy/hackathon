from fastapi.testclient import TestClient

from app.forms import cpgrams
from app.main import app

client = TestClient(app)


def test_health_without_key_does_not_leak():
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert isinstance(body["sarvam_key_set"], bool)
    assert "sarvam_api_key" not in r.text.lower()
    assert body["models"]["stt"] == "saaras:v4"


def test_schema_shape():
    body = client.get("/api/forms/cpgrams/schema").json()
    ids = [f["id"] for f in body["fields"]]
    assert ids == [
        "name",
        "gender",
        "address",
        "country",
        "state",
        "district",
        "pincode",
        "mobile",
        "phone",
        "email",
        "captcha",
    ]
    captcha = next(f for f in body["fields"] if f["id"] == "captcha")
    assert captcha["auto_fill"] is False
    assert "Telangana" in body["states"]


def test_all_states_and_uts_present():
    assert len(cpgrams.states()) == 36


def test_telangana_and_ap_district_counts():
    ts = cpgrams.districts("Telangana")
    ap = cpgrams.districts("Andhra Pradesh")
    assert ts is not None and len(ts) == 33 and len(set(ts)) == 33
    assert ap is not None and len(ap) == 26 and len(set(ap)) == 26
    for d in ["Hanamkonda", "Warangal", "Hyderabad", "Medchal-Malkajgiri", "Ranga Reddy"]:
        assert d in ts


def test_aliases_point_to_real_options():
    all_names = set(cpgrams.states())
    for s in cpgrams.states():
        all_names.update(cpgrams.districts(s) or [])
    for alias, target in cpgrams.aliases().items():
        assert target in all_names, f"alias {alias!r} -> unknown {target!r}"


def test_districts_endpoint_case_insensitive():
    r = client.get("/api/forms/cpgrams/districts", params={"state": "telangana", "delay": False})
    assert r.status_code == 200
    assert "Hanamkonda" in r.json()["districts"]


def test_districts_unknown_state_404():
    r = client.get("/api/forms/cpgrams/districts", params={"state": "Atlantis", "delay": False})
    assert r.status_code == 404


def test_keyterms_capped():
    terms = cpgrams.stt_keyterms("Uttar Pradesh")
    assert len(terms) <= 50
    assert terms[:3] == ["Aadhaar", "Pincode", "CPGRAMS"]
