# TalkFill

Voice-first filler for Indian government forms (Scaler × Wispr — *India Runs on Voice*).

Citizens and CSC/MeeSeva operators speak naturally in **Telugu, Hindi, or code-mixed** speech. TalkFill maps the utterance onto official form fields, fills them on screen, reads back a short confirmation, and **stops before CAPTCHA and Submit** so a human stays in control.

**Round 2 ships two surfaces on one FastAPI backend:**

| Surface | How to open | Purpose |
|---|---|---|
| Docker web app (CPGRAMS **replica**) | `http://localhost:5173` | Zero-key judge reproducibility |
| Chrome **side panel** extension | Load `extension/` unpacked | Live fill on [pgportal.gov.in/Registration](https://pgportal.gov.in/Registration) |

Theme: public infrastructure and civic services. Demo target: CPGRAMS citizen registration.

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

Optional Sarvam Indic stack (STT / LLM / TTS):

```bash
cp .env.example .env
# edit .env — set SARVAM_API_KEY only; never commit .env
docker compose up --build
```

Defaults when keyed: `saaras:v4` (speech-to-text, auto language detect) · `sarvam-105b` with thinking off (decides fill vs answer) · `bulbul:v4-flash` (spoken reply, `bulbul:v3` fallback) · vision reserved `gemma4`.

---

## Live portal (Chrome extension)

1. Backend on `http://localhost:8000` (started by compose, or local uvicorn).
2. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → select the `extension/` folder.
3. Open https://pgportal.gov.in/Registration.
4. Click the TalkFill toolbar icon (side panel) → **Inspect page** → speak or type a turn.
5. First microphone use: **Mic permission** in the side panel (MV3 side-panel mic grant).

Details: [`extension/README.md`](extension/README.md).

**Demo utterance (hi-IN):**

`Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, email ramesh.kumar@example.com.`

Live portal spells the district **Hanumakonda**; the extension maps Hanamkonda → Hanumakonda. Country defaults to India if omitted.

---

## Guardrails

- Never auto-clicks **Submit**
- Never fills or solves **CAPTCHA**
- Without `SARVAM_API_KEY`, Demo Mode still runs (browser Web Speech + rules parser + browser TTS)
- Audio / transcripts are processed in memory for the turn — not persisted
- Frontend uses relative `/api/...` URLs only (nginx / Vite proxy)

---

## Environment variables

See [`.env.example`](.env.example). All are optional. Compose must start when `.env` is missing.

| Variable | Default | Role |
|---|---|---|
| `SARVAM_API_KEY` | _(empty)_ | Unlocks Sarvam; empty → Demo Mode |
| `SARVAM_STT_MODEL` | `saaras:v4` | Speech-to-text |
| `SARVAM_STT_MODE` | `codemix` | STT output mode |
| `SARVAM_LLM_MODEL` | `sarvam-105b` | Brain: fill vs answer, maps speech to fields |
| `SARVAM_LLM_REASONING_EFFORT` | `none` | `none` = thinking off (fastest); `low`/`medium`/`high` turn it on |
| `SARVAM_LLM_PATH` | _(auto)_ | Force `/v1/chat/completions` or `/v2/chat/completions` |
| `SARVAM_VISION_MODEL` | `gemma4` | Reserved for later screen vision |
| `SARVAM_TTS_MODEL` | `bulbul:v4-flash` | Spoken read-back |
| `SARVAM_TTS_FALLBACK_MODEL` | `bulbul:v3` | TTS fallback |

---

## Project layout

```
backend/      FastAPI — health, CPGRAMS schema, /api/voice/text-turn, tests
frontend/     React + Vite + Tailwind — replica form, fillEngine, Demo Mode mic
extension/    MV3 side panel — live DOM inspect + Select2-aware fill
docs/         SPEC.md, DECISIONS.md, DEMO_SCRIPT.md
docker-compose.yml
.env.example
```

---

## Validation checklist (before submit)

Use this as the friend-clone / self-check. Full rationale lives in [`docs/DECISIONS.md`](docs/DECISIONS.md).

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

- [ ] Pytest green
- [ ] Ruff clean (or only known allowed noise)

### C — Live extension (demo path)

- [ ] Backend up on `:8000`
- [ ] Extension loaded unpacked from `extension/`
- [ ] On Registration page: **Inspect** lists live fields / Select2
- [ ] Text or voice turn fills live Name, Sex, Address1, Telangana → Hanumakonda, etc.
- [ ] Captcha on the live page remains empty; Submit not clicked by TalkFill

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

## What happens if Sarvam is costly or down?

Demo Mode keeps the product runnable: browser speech recognition, local rule parser, browser `speechSynthesis`. Graders never need a Sarvam key. When a key is present, the same pipelines can call Saaras / GLM Flash / Bulbul; failures should fall back rather than dead-end (see roadmap for full `/api/voice/turn` wiring).

---

## Roadmap (later rounds)

- Wire `/api/voice/turn` (audio) end-to-end with Sarvam + fallbacks  
- Richer review modal + spoken required-field audit  
- Vision (`gemma4`) when DOM is hostile  
- CEIR / RTI forms · form Q&A with web search · CSC operator mode  

Built with voice-driven development using Wispr Flow.
