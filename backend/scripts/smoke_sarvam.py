"""Smoke-test the three Sarvam APIs with tiny inputs. Never prints the key.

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

        # 3) Chat (glm5.3-flash / gemma4 → /v2; conversations → /v1).
        model = env("SARVAM_LLM_MODEL", "glm5.3-flash")
        effort = env("SARVAM_LLM_REASONING_EFFORT", "low")
        path = (
            "/v1/chat/completions"
            if model == "sarvam-105b-conversations"
            else "/v2/chat/completions"
        )
        # Reasoning models bill thinking tokens against max_tokens — keep headroom.
        body: dict = {
            "model": model,
            "messages": [
                {"role": "system", "content": 'Reply with JSON only: {"ok": true}'},
                {"role": "user", "content": "ping"},
            ],
            "temperature": 0.1,
            "max_tokens": 256,
        }
        if model.startswith("glm") or model.startswith("gemma") or model.startswith(
            "deepseek"
        ):
            body["reasoning_effort"] = effort
        t = time.perf_counter()
        r = c.post(f"{BASE}{path}", headers=h, json=body)
        ms = round((time.perf_counter() - t) * 1000)
        if r.status_code == 200:
            msg = r.json()["choices"][0]["message"]
            content = msg.get("content")
            print(f"LLM  OK   {model} via {path} {ms} ms content={str(content)[:80]!r}")
        else:
            ok = False
            print(f"LLM  FAIL {model} via {path} HTTP {r.status_code}: {short(r)}")

    print("ALL OK" if ok else "SOME CHECKS FAILED")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
