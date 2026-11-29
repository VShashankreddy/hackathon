"""Smoke-test the three Sarvam APIs. Never prints the key.

STT and TTS get tiny inputs. The LLM gets the real /api/assist/turn prompt with the
Hinglish demo sentence, tried on each route / "thinking off" variant, so the output
tells you which one to configure (fastest OK line wins).

Usage (from repo root, key in .env or the environment):
    cd backend && .venv/bin/python scripts/smoke_sarvam.py
or inside Docker:
    docker compose run --rm backend python scripts/smoke_sarvam.py
"""

from __future__ import annotations

import base64
import io
import json
import os
import sys
import time
import wave
from pathlib import Path

import httpx

BASE = "https://api.sarvam.ai"


def load_key() -> str:
    key = os.environ.get("SARVAM_API_KEY", "").strip()
    env = Path(__file__).resolve().parents[2] / ".env"
    if not key and env.exists():
        for line in env.read_text().splitlines():
            if line.startswith("SARVAM_API_KEY="):
                key = line.split("=", 1)[1].split("#", 1)[0].strip().strip("\"'")
    return key


def env(name: str, default: str) -> str:
    return os.environ.get(name) or default


DEMO_HI = (
    "Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, "
    "district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, "
    "email ramesh.kumar@example.com."
)
EXPECTED = {
    "name": "Ramesh Kumar",
    "gender": "Male",
    "state": "Telangana",
    "district": "Hanamkonda",
    "pincode": "506001",
    "mobile": "9848012345",
    "email": "ramesh.kumar@example.com",
}


def brain_messages() -> list[dict[str, str]]:
    """The exact prompt /api/assist/turn sends, for the Hinglish demo sentence."""
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from app.forms import cpgrams
    from app.parse.brain import build_messages

    fields = [
        {
            "key": f["id"],
            "label": f["label"],
            "type": f["type"],
            "required": f["required"],
            "options": f.get("options") or (cpgrams.states() if f["id"] == "state" else []),
            "value": "India" if f["id"] == "country" else "",
        }
        for f in cpgrams.FIELDS
    ]
    page = {
        "title": "CPGRAMS Registration",
        "url": "http://localhost:5173/",
        "text": "",
        "fields": fields,
    }
    return build_messages(DEMO_HI, "hi-IN", page, [])


def check_mapping(content: str) -> str:
    from app.parse.llm_mapper import ExtractError, parse_mapping

    try:
        m = parse_mapping(content)
    except ExtractError as e:
        return f"invalid JSON ({e}): {content[:80]!r}"
    got = {a.field: str(a.value) for a in m.actions}
    wrong = [k for k, v in EXPECTED.items() if got.get(k, "").lower() != v.lower()]
    return (
        f"valid, intent={m.intent}, {len(EXPECTED) - len(wrong)}/{len(EXPECTED)} fields right"
        + (f" (check: {', '.join(wrong)})" if wrong else "")
    )


def short(r: httpx.Response) -> str:
    return r.text[:300].replace("\n", " ")


def main() -> int:
    key = load_key()
    if not key or key == "your_sarvam_api_key_here":
        print("SARVAM_API_KEY not set — nothing to test (Demo Mode).")
        return 1
    h = {"api-subscription-key": key}
    ok = True
    wav_bytes: bytes | None = None

    with httpx.Client(timeout=30) as c:
        # 1) TTS first, so its audio can feed STT.
        tts_model = env("SARVAM_TTS_MODEL", "bulbul:v4-flash")
        for model, speaker in [
            (tts_model, env("SARVAM_TTS_SPEAKER", "")),
            (
                env("SARVAM_TTS_FALLBACK_MODEL", "bulbul:v3"),
                env("SARVAM_TTS_FALLBACK_SPEAKER", "shubh"),
            ),
        ]:
            spk = speaker or "(default)"
            body = {
                "text": "నా పేరు రమేష్ కుమార్.",
                "language_code": "te-IN",
                "model": model,
                "pace": 0.95,
            }
            if speaker:
                body["speaker"] = speaker
            t = time.perf_counter()
            r = c.post(f"{BASE}/text-to-speech", headers=h, json=body)
            ms = round((time.perf_counter() - t) * 1000)
            if r.status_code == 200 and r.json().get("audios"):
                wav_bytes = base64.b64decode(r.json()["audios"][0])
                print(f"TTS  OK   {model} spk={spk} {ms} ms, {len(wav_bytes)} bytes")
                break
            print(f"TTS  FAIL {model} spk={spk} HTTP {r.status_code}: {short(r)}")
        else:
            ok = False

        # 2) STT on the TTS audio (or 1 s of silence).
        if wav_bytes is None:
            buf = io.BytesIO()
            with wave.open(buf, "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(16000)
                w.writeframes(b"\x00\x00" * 16000)
            wav_bytes = buf.getvalue()
        t = time.perf_counter()
        r = c.post(
            f"{BASE}/speech-to-text",
            headers=h,
            files={"file": ("smoke.wav", wav_bytes, "audio/wav")},
            data={
                "model": env("SARVAM_STT_MODEL", "saaras:v4"),
                "mode": env("SARVAM_STT_MODE", "codemix"),
                "language_code": "unknown",
                "keyterms": json.dumps(["Ramesh Kumar", "Telangana"]),
            },
        )
        ms = round((time.perf_counter() - t) * 1000)
        if r.status_code == 200:
            j = r.json()
            print(f"STT  OK   {ms} ms lang={j.get('language_code')} text={j.get('transcript')!r}")
        else:
            ok = False
            print(f"STT  FAIL HTTP {r.status_code}: {short(r)}")

        # 3) Chat. The docs disagree on how to turn sarvam-105b's thinking off and on which
        #    route it lives, so try each variant with the REAL brain prompt and report.
        model = env("SARVAM_LLM_MODEL", "sarvam-105b")
        variants = [
            ("/v1/chat/completions", None),
            ("/v1/chat/completions", "none"),
            ("/v2/chat/completions", None),
        ]
        if os.environ.get("SARVAM_LLM_PATH"):
            variants.insert(0, (os.environ["SARVAM_LLM_PATH"], None))
        messages = brain_messages()
        any_llm_ok = False
        for path, effort in variants:
            body: dict = {
                "model": model,
                "messages": messages,
                "temperature": 0.1,
                "max_tokens": 1200,
                "n": 1,
                "reasoning_effort": effort,
            }
            label = f"{model} via {path} reasoning_effort={json.dumps(effort)}"
            t = time.perf_counter()
            try:
                r = c.post(f"{BASE}{path}", headers=h, json=body, timeout=40)
            except httpx.HTTPError as e:
                print(f"LLM  FAIL {label}: {type(e).__name__}")
                continue
            ms = round((time.perf_counter() - t) * 1000)
            if r.status_code != 200:
                print(f"LLM  FAIL {label} HTTP {r.status_code}: {short(r)}")
                continue
            j = r.json()
            msg = j["choices"][0]["message"]
            usage = j.get("usage") or {}
            thinking = bool(msg.get("reasoning_content"))
            verdict = check_mapping(msg.get("content") or "")
            any_llm_ok = any_llm_ok or verdict.startswith("valid")
            print(
                f"LLM  {'OK  ' if verdict.startswith('valid') else 'BAD '} {label} {ms} ms "
                f"tokens={usage.get('completion_tokens')} thinking={'yes' if thinking else 'no'} "
                f"→ {verdict}"
            )
        ok = ok and any_llm_ok
        print("     Use the fastest OK variant: set SARVAM_LLM_PATH / SARVAM_LLM_REASONING_EFFORT.")

    print("ALL OK" if ok else "SOME CHECKS FAILED")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
