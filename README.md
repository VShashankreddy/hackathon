# TalkFill

Voice-first filler for Indian government forms (Scaler × Wispr — *India Runs on Voice*).

You speak in **Telugu, Hindi, or code-mixed** speech. TalkFill maps that onto the fields on screen, fills them visibly, reads back a short confirmation, and **stops before CAPTCHA and Submit**.

Two surfaces share one FastAPI backend:

| Surface | How to open | What it does |
|---|---|---|
| Docker web app (CPGRAMS **replica**) | `http://localhost:5173` | Registration form that runs with zero keys |
| Chrome **side panel** | Load `extension/` unpacked | Reads any `http` or `https` form you have open |

On the extension, **Read screen** screenshots the visible tab and inventories the form (labels, values, options, and visible help or FAQ text, including fields below the fold). That goes to `POST /api/vision` (`gemma4`). Later turns stay on that screen read until you click **Read screen** again: the brain answers from it or returns fill actions. The panel writes text, radios, checkboxes, and selects. Select2 is written in the page world by the service worker, because content scripts cannot see the page's jQuery and many `.gov.in` sites block inline scripts.

The Sarvam key stays in `.env` on the server. It is not in the extension.

---

## Quick start (no secrets required)

Judges and friends should be able to start with **no** `.env` and **no** API keys.

```bash
git clone https://github.com/VShashankreddy/hackathon.git
cd hackathon
docker compose up --build
```

Open **http://localhost:5173**. Without a key a "Sarvam API key not set" dialog explains Demo Mode — click **Continue in Demo Mode**.

Stop: `Ctrl+C` (or `docker compose down` if you started with `-d`). Rebuild after pulling changes: `docker compose up --build`.

You should see:

1. The CPGRAMS-style registration form (banner: prototype replica)
2. A **Demo Mode** banner (browser speech + local rule parser)
3. Hold-to-speak / sample utterance buttons / typed turn box

Optional Sarvam stack (STT / brain / vision / TTS):

```bash
cp .env.example .env
# edit .env — set SARVAM_API_KEY only; never commit .env
docker compose up --build
```

Defaults when keyed: `saaras:v4` (speech-to-text, auto language detect) · `sarvam-105b` with thinking off (decides fill vs answer) · `gemma4` (screen vision on `POST /api/vision`) · `bulbul:v4-flash` (spoken reply, `bulbul:v3` fallback).

### Load the Chrome extension

1. Backend on `http://localhost:8000` (compose starts it, or run uvicorn yourself).
2. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → select the `extension/` folder.
3. Open any `http` or `https` form. After you reload the extension, refresh that tab.
4. Click the TalkFill toolbar icon. Click **Read screen**.
5. Hold **Hold to speak**, or type. The first time Chrome blocks the mic, use **Mic permission** in the panel.

Details: [`extension/README.md`](extension/README.md). To upload the extension, zip the `extension/` files Chrome loads so `manifest.json` is at the root of the zip.

**Demo utterance (hi-IN),** for the replica and for a CPGRAMS-shaped registration:

`Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, email ramesh.kumar@example.com.`

The live portal spells the district **Hanumakonda**. The filler matches Hanamkonda to that option.

---

## Guardrails

- Never auto-clicks **Submit**
- Never fills or solves **CAPTCHA**, and never fills **password**, **OTP**, or **Aadhaar**
- `POST /api/vision` drops those fields and masks mobile- and Aadhaar-like numbers in page text
- Without `SARVAM_API_KEY`, the replica still runs (browser Web Speech + rules parser + browser TTS)
- Without a key, the extension's Read screen keeps the DOM field list only. Vision, and answers about an unfamiliar form, do not run. The rule parser can still fill a CPGRAMS-shaped registration from the demo utterance
- Audio / transcripts are processed in memory for the turn — not persisted
- The web app uses relative `/api/...` URLs only (nginx / Vite proxy). The extension calls `http://localhost:8000`

---

## Environment variables

See [`.env.example`](.env.example). All are optional. Compose must start when `.env` is missing.

| Variable | Default | Role |
|---|---|---|
| `SARVAM_API_KEY` | _(empty)_ | Unlocks Sarvam. Empty → Demo Mode on the replica; vision returns 503 |
| `SARVAM_STT_MODEL` | `saaras:v4` | Speech-to-text (`POST /api/stt`) |
| `SARVAM_STT_MODE` | `codemix` | STT output mode |
| `SARVAM_LLM_MODEL` | `sarvam-105b` | Brain: fill vs answer, maps speech to fields |
| `SARVAM_LLM_REASONING_EFFORT` | `none` | `none` = thinking off (fastest); `low`/`medium`/`high` turn it on |
| `SARVAM_LLM_PATH` | _(auto)_ | Force `/v1/chat/completions` or `/v2/chat/completions` |
| `SARVAM_VISION_MODEL` | `gemma4` | `POST /api/vision`. Screenshot is a base64 data URI; no `reasoning_effort` |
| `SARVAM_TTS_MODEL` | `bulbul:v4-flash` | Spoken read-back |
| `SARVAM_TTS_FALLBACK_MODEL` | `bulbul:v3` | TTS fallback |

---

## No key vs with a key

| | No `SARVAM_API_KEY` | Key set |
|---|---|---|
| Replica (`:5173`) | Browser speech → `/api/brain` (rule parser) → browser voice. Sample utterance fills the registration form. | `/api/stt` → `/api/brain` (`sarvam-105b`) → `/api/tts` |
| Extension Read screen | `/api/vision` returns 503 `sarvam_key_not_set`. Panel keeps the DOM field list. | Screenshot + DOM → `gemma4` → cleaned `page_context` |
| Questions about an unfamiliar form | Do not run. The rule parser cannot answer from that page. | Brain answers from the screen text |
| Fills | CPGRAMS-shaped registration from the demo utterance | Any fields vision returned (text, radio, checkbox, select) |
| Extension mic / voice | Chrome speech recognition. Browser speaks the reply (`/api/tts` is 503). | Mic is still Chrome speech. Spoken reply uses Bulbul, then browser voice if TTS fails |

`/api/stt` and `/api/tts` return 503 `{"error":"sarvam_key_not_set"}` with no key, and 502 when Sarvam fails. `/api/brain` does not 503: it uses the rule parser (`engine: demo-rules`), or `sarvam-fallback-rules` if the LLM call fails. CPGRAMS field ids still use the original validator. Other page fields go through `validate_page_actions`.

---

## Project layout

```
backend/      FastAPI — /api/stt, /api/brain, /api/tts, /api/vision, CPGRAMS schema, tests
frontend/     React + Vite + Tailwind — replica form, fillEngine, Demo Mode mic
extension/    MV3 side panel — Read screen, on-demand page scripts, fill on any http(s) form
docs/         SPEC.md (original brief), DECISIONS.md, DEMO_SCRIPT.md
docker-compose.yml
.env.example
```

Extension scripts injected on demand: `pageReader.js`, `fillAny.js`, `content.js`. `mapping.js` and `fillLive.js` remain from the older CPGRAMS-only path and are not injected. Vision code: `backend/app/sarvam/vision.py`, `backend/app/parse/screen.py`.

---

## Validation checklist (before submit)

Use this as the friend-clone / self-check. Choices are logged in [`docs/DECISIONS.md`](docs/DECISIONS.md).

### A — Grading gate (must pass with zero keys)

- [ ] Fresh clone; **no** `.env` present
- [ ] `docker compose up --build` completes
- [ ] `http://localhost:5173` shows the TalkFill / CPGRAMS replica main screen (not a default nginx page)
- [ ] Demo Mode banner visible
- [ ] `GET http://localhost:8000/api/health` → `sarvam_key_set: false`, no key leaked in body
- [ ] Typed or sample turn fills Name / Gender / State→District (green flash)
- [ ] Captcha field stays empty; Submit stays gated until review (where implemented)

### B — Backend tests

```bash
cd backend
python -m venv .venv && source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt -r requirements-dev.txt
pytest
ruff check .
```

- [ ] Pytest green (vision tests included)
- [ ] Ruff clean (or only known allowed noise)

### C — Extension

- [ ] Backend up on `:8000`
- [ ] Extension loaded unpacked from `extension/`
- [ ] On an `http`/`https` form: **Read screen** lists fields
- [ ] With no key, the panel says vision needs the key and keeps the DOM field list. The demo utterance can still fill a CPGRAMS-shaped registration
- [ ] With a key, a follow-up turn answers from that screen or fills text, radio, checkbox, and select fields. Select2 updates on the page
- [ ] Captcha, password, OTP, and Aadhaar stay empty. Submit is not clicked

### D — Secrets & repo hygiene

- [ ] `.env` is gitignored and **not** in the commit
- [ ] `.env.example` has placeholders only
- [ ] Repo is **public** for judges
- [ ] README quick start matches what a stranger actually runs

### E — Submission package

- [ ] Public GitHub URL
- [ ] YouTube demo ≤ 3 minutes (replica and/or live extension)
- [ ] Pitch deck PDF (problem/solution, users/scale, dependencies + failure plan, launch)
- [ ] Optional live link — bonus only

---

## What happens if Sarvam is down or there is no key?

The replica keeps running: browser speech recognition, the local rule parser, browser `speechSynthesis`. Graders never need a Sarvam key for that form.

The extension still opens. Read screen stores the DOM inventory when vision returns 503. Fills that depend on understanding an unfamiliar page, and answers about that page, wait until a key is set. A failed vision call leaves the last successful read in place.

When a key is present, the replica can call Saaras, `sarvam-105b`, and Bulbul. The extension's Read screen calls `gemma4`. Brain or TTS failures fall back to the rule parser and browser voice.

---

## Still open

- Side-panel mic is Chrome speech recognition. `/api/stt` is not wired there yet
- Richer review modal on live pages
- CEIR / RTI as first-class schemas, web-search Q&A, CSC operator mode

Built with voice-driven development using Wispr Flow.
