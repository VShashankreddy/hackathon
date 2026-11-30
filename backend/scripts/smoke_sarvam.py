"""Smoke-test the Sarvam APIs with as few paid calls as possible. Never prints the key.

Default run = 3 paid calls: TTS once (tiny Telugu sentence), STT once (on that TTS
audio, ~2 s), and the LLM once (the real /api/assist/turn prompt with the Hinglish demo
sentence). The LLM "thinking off" variants are tried in order and the run stops at the
first one that returns valid JSON — normally the first.

Usage (from the backend folder; key in ../.env or the environment):
    .venv/bin/python scripts/smoke_sarvam.py               # 3 calls
    .venv/bin/python scripts/smoke_sarvam.py --dry-run     # 0 calls, shows what would be sent
    .venv/bin/python scripts/smoke_sarvam.py --only llm    # 1 call (just the LLM)
    .venv/bin/python scripts/smoke_sarvam.py --only tts --only stt
    .venv/bin/python scripts/smoke_sarvam.py --all-variants  # compare all 3 LLM variants
Inside Docker:
    docker compose run --rm backend python scripts/smoke_sarvam.py
"""

from __future__ import annotations

import argparse
import base64
import io
import json
import os
import sys
import time
import wave
from pathlib import Path

import httpx

BASE = os.environ.get("SARVAM_BASE_URL", "https://api.sarvam.ai").rstrip("/")
TTS_TEXT = "నా పేరు రమేష్ కుమార్."
STEPS = ("tts", "stt", "llm")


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


def silence_wav() -> bytes:
    """1 s of 16 kHz silence, made locally (no paid call)."""
    buf = io.BytesIO()
    with wave.open(buf, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(16000)
        w.writeframes(b"\x00\x00" * 16000)
    return buf.getvalue()


def llm_variants() -> list[tuple[str, str | None]]:
    """Route + reasoning_effort combos for "thinking off", most likely first."""
    variants: list[tuple[str, str | None]] = [
        ("/v1/chat/completions", None),
        ("/v1/chat/completions", "none"),
        ("/v2/chat/completions", None),
    ]
    forced = os.environ.get("SARVAM_LLM_PATH")
    if forced:
        variants = [(forced, None)] + [v for v in variants if v != (forced, None)]
    return variants


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Sarvam smoke test (minimal paid calls).")
    p.add_argument(
        "--only",
        action="append",
        choices=STEPS,
        help="run only this step (repeatable); default: all three",
    )
    p.add_argument(
        "--all-variants",
        action="store_true",
        help="try every LLM thinking-off variant instead of stopping at the first that works",
    )
    p.add_argument(
        "--dry-run", action="store_true", help="show the planned calls; make no requests"
    )
    return p.parse_args(argv)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    steps = list(dict.fromkeys(args.only)) if args.only else list(STEPS)
    model = env("SARVAM_LLM_MODEL", "sarvam-105b")
    variants = llm_variants()

    if args.dry_run:
        print(f"DRY RUN — no requests. Base URL: {BASE}")
        if "tts" in steps:
            print(
                f"  TTS  {env('SARVAM_TTS_MODEL', 'bulbul:v4-flash')}: {len(TTS_TEXT)} chars"
                f" (+1 call to {env('SARVAM_TTS_FALLBACK_MODEL', 'bulbul:v3')} only if it fails)"
            )
        if "stt" in steps:
            src = "the TTS audio (~2 s)" if "tts" in steps else "1 s of local silence"
            print(f"  STT  {env('SARVAM_STT_MODEL', 'saaras:v4')}: {src}")
        if "llm" in steps:
            m = brain_messages()
            chars = sum(len(x["content"]) for x in m)
            n = f"all {len(variants)}" if args.all_variants else "1 (up to 3 if earlier ones fail)"
            print(f"  LLM  {model}: prompt {chars} chars, max_tokens 1200, calls: {n}")
            for path, effort in variants:
                print(f"         {path} reasoning_effort={json.dumps(effort)}")
        return 0

    key = load_key()
    if not key or key == "your_sarvam_api_key_here":
        print("SARVAM_API_KEY not set — nothing to test (Demo Mode). Add it to .env first.")
        return 1
    h = {"api-subscription-key": key}
    ok = True
    calls = {"tts": 0, "stt": 0, "llm": 0}
    wav_bytes: bytes | None = None

    with httpx.Client(timeout=30) as c:
        # 1) TTS first, so its audio can feed STT. Fallback model only if the first fails.
        if "tts" in steps:
            for tts_model, speaker in [
                (env("SARVAM_TTS_MODEL", "bulbul:v4-flash"), env("SARVAM_TTS_SPEAKER", "")),
                (
                    env("SARVAM_TTS_FALLBACK_MODEL", "bulbul:v3"),
                    env("SARVAM_TTS_FALLBACK_SPEAKER", "shubh"),
                ),
            ]:
                spk = speaker or "(default)"
                body = {
                    "text": TTS_TEXT,
                    "language_code": "te-IN",
                    "model": tts_model,
                    "pace": 0.95,
                }
                if speaker:
                    body["speaker"] = speaker
                t = time.perf_counter()
                calls["tts"] += 1
                r = c.post(f"{BASE}/text-to-speech", headers=h, json=body)
                ms = round((time.perf_counter() - t) * 1000)
                if r.status_code == 200 and r.json().get("audios"):
                    wav_bytes = base64.b64decode(r.json()["audios"][0])
                    print(f"TTS  OK   {tts_model} spk={spk} {ms} ms, {len(wav_bytes)} bytes")
                    break
                print(f"TTS  FAIL {tts_model} spk={spk} HTTP {r.status_code}: {short(r)}")
            else:
                ok = False

        # 2) STT on the TTS audio, or on local silence (proves key + route only).
        if "stt" in steps:
            audio = wav_bytes or silence_wav()
            t = time.perf_counter()
            calls["stt"] += 1
            r = c.post(
                f"{BASE}/speech-to-text",
                headers=h,
                files={"file": ("smoke.wav", audio, "audio/wav")},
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
                print(
                    f"STT  OK   {ms} ms lang={j.get('language_code')} text={j.get('transcript')!r}"
                )
            else:
                ok = False
                print(f"STT  FAIL HTTP {r.status_code}: {short(r)}")

        # 3) LLM with the real brain prompt; stop at the first variant that works.
        if "llm" in steps:
            messages = brain_messages()
            working: str | None = None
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
                calls["llm"] += 1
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
                good = verdict.startswith("valid")
                print(
                    f"LLM  {'OK  ' if good else 'BAD '} {label} {ms} ms "
                    f"tokens in/out={usage.get('prompt_tokens')}/{usage.get('completion_tokens')} "
                    f"thinking={'yes' if thinking else 'no'} → {verdict}"
                )
                if good:
                    working = working or label
                    if not args.all_variants:
                        break
            if working is None:
                ok = False
            elif not args.all_variants:
                print(f"     Working config: {working}")

    total = sum(calls.values())
    print(
        f"Made {total} paid Sarvam call{'s' if total != 1 else ''} "
        f"(TTS {calls['tts']}, STT {calls['stt']}, LLM {calls['llm']})"
    )
    print("ALL OK" if ok else "SOME CHECKS FAILED")
    return 0 if ok else 2


if __name__ == "__main__":
    sys.exit(main())
