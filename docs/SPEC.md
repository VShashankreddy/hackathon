# TalkFill — Round 2 build brief for Claude Code

**Current status (7 Dec 2026).** This file is the original Round 2 brief. The product now also has a vision-backed Chrome extension that reads any http(s) form (`POST /api/vision`, gemma4). For what runs today, read the root `README.md` and `CLAUDE.md`. The sections below are the historical brief.

You are building the first working draft of **TalkFill** for the Scaler × Wispr "India Runs on Voice" hackathon (Round 2). Read this whole file before writing any code. Work in the current directory (`hackathon/`).

## 0. Ground rules (read first, follow always)

1. **Deadline is tight (submission 30 Nov, 11:59 pm IST).** Prefer simple, boring, working code over clever code. One core flow that works end to end beats many half-features.
2. **Never hardcode or commit secrets.** The only secret is `SARVAM_API_KEY`. It lives in `.env` (git-ignored). Never print it in logs. Never ask me to paste it into chat — I will put it in `.env` myself.
3. **The app MUST start with `docker compose up --build` and show its main screen with NO `.env` file and NO keys.** This is a hard hackathon rule. Features needing the key must degrade gracefully ("Sarvam key not set — running in Demo Mode").
4. **Verify the Sarvam API against the live docs before coding each integration.** Docs index: `https://docs.sarvam.ai/llms.txt` (append `.md` to doc pages for markdown, e.g. `https://docs.sarvam.ai/api/getting-started/models/saaras.md`). If a Sarvam docs MCP server is connected, use it. The details in section 4 were checked on 29 Nov 2026 but confirm field names you are unsure of (marked ⚠️).
5. **Work milestone by milestone (section 8).** After each milestone: run the checks listed, `git commit` with a clear message, then give me a short summary (what works, what doesn't, what I should test by hand). Don't stop to ask questions you can answer from this file or the docs; make a sensible choice, note it in `docs/DECISIONS.md`, and continue. Do stop and ask if something blocks the core flow.
6. **First action:** create `CLAUDE.md` at the repo root containing a 15–25 line summary of this brief (product, architecture, hard rules, milestone list, current milestone status) and copy this file to `docs/SPEC.md`. Keep `CLAUDE.md`'s status section updated after each milestone so future sessions can resume.
7. Never make TalkFill click a final Submit or solve a CAPTCHA. Human-in-the-loop is a core product guarantee, not a missing feature.

## 1. Product in one paragraph

TalkFill turns a text-heavy Indian government form into a voice-first experience. A citizen (or a CSC/MeeSeva operator helping them) holds a mic button and speaks naturally in **Telugu, Hindi, or code-mixed Hinglish/Tenglish** — e.g. *"Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, email ramesh.kumar@example.com."* TalkFill transcribes it, maps it to the form's fields in official portal format (English/Latin text, 0–9 digits, exact dropdown options), fills the form visibly (each field flashes green), **reads back what it filled aloud in the user's language**, accepts spoken corrections ("district Warangal nahi, Hanamkonda" → only District changes), and on "Review" shows + speaks a summary of filled and missing required fields. It never submits on its own.

Theme: **Public infrastructure and civic services.** Target form for the draft: a faithful replica of the **CPGRAMS citizen registration form** (`https://pgportal.gov.in/Registration`).

## 2. Scope of THIS draft

**In scope (must work end to end):**
- Dockerized web app with the CPGRAMS replica form, hold-to-speak, STT → LLM mapping → fill → TTS read-back → corrections → review gate.
- Demo Mode when no key is set (browser speech + rule-based parser + browser TTS).
- A developer "debug panel" (transcript, JSON actions, per-step latency) — great for the demo video.
- Tests for the parsing/normalization logic.

**Round-2 addition:** thin Chrome MV3 side panel under `extension/` for live `pgportal.gov.in/Registration` (DOM inspect + Select2 fill via same `/api/voice/text-turn`). Still out of scope for this draft: screen-share/vision scanning, model switcher, CEIR/RTI forms, web-search Q&A, user accounts, databases.

**But design for the extension later:** keep the form-filling logic in a framework-agnostic module (`frontend/src/fill/fillEngine.ts`) that takes a field schema + actions and operates on real DOM elements by selector (native value setters + `input`/`change`/`blur` events, waiting for dependent dropdowns to populate). The React replica should render plain `<input>`, `<select>`, radio elements with stable `id`/`name` attributes so the same engine works on it and, later, on the real portal.

## 3. Architecture

```
hackathon/
├── CLAUDE.md
├── README.md
├── docker-compose.yml
├── .env.example
├── .gitignore              # must include .env, node_modules, __pycache__, dist, .venv
├── docs/ SPEC.md, DECISIONS.md, DEMO_SCRIPT.md
├── backend/                # Python 3.12, FastAPI, httpx, pydantic v2, rapidfuzz, pytest
│   ├── Dockerfile
│   ├── pyproject.toml or requirements.txt (pin versions)
│   └── app/
│       ├── main.py         # FastAPI app, routers, CORS for dev, /api/health
│       ├── config.py       # settings from env; SARVAM_API_KEY optional
│       ├── sarvam/         # stt.py, llm.py, tts.py — thin async httpx clients
│       ├── forms/          # cpgrams.py: field schema; data/states_districts.json
│       ├── parse/          # llm_mapper.py, rule_parser.py (Demo Mode), normalize.py, validate.py
│       ├── readback.py     # deterministic read-back text templates (te/hi/en)
│       └── tests/
└── frontend/               # React + TypeScript + Vite + Tailwind
    ├── Dockerfile          # multi-stage: build with node, serve with nginx
    ├── nginx.conf          # serves SPA, proxies /api/* to backend:8000
    └── src/
        ├── App.tsx
        ├── components/     # CpgramsForm, MicButton, ReviewModal, DebugPanel, StatusBanner, LanguagePicker
        ├── fill/fillEngine.ts
        ├── audio/recorder.ts   # MediaRecorder hold-to-speak
        ├── speech/demoSpeech.ts # Web Speech API fallback (STT + speechSynthesis)
        └── api.ts
```

**docker-compose.yml requirements:**
- Two services: `backend` (port 8000) and `frontend` (nginx, host port **5173** → container 80).
- Pass the key with `environment: SARVAM_API_KEY: ${SARVAM_API_KEY:-}` (plus the other optional vars below with defaults). Do NOT use a required `env_file:` — compose must not fail when `.env` is missing. (Compose auto-reads `.env` if present.)
- Backend healthcheck on `/api/health`; frontend `depends_on` backend.
- Frontend calls the backend only via relative `/api/...` URLs (nginx proxy) — no hardcoded `localhost:8000` in the browser bundle. For `npm run dev`, configure the Vite dev-server proxy the same way.

**.env.example** (placeholders only, every variable documented with a comment):
```
SARVAM_API_KEY=your_sarvam_api_key_here
SARVAM_STT_MODEL=saaras:v4
SARVAM_STT_MODE=codemix
SARVAM_LLM_MODEL=sarvam-105b-conversations
SARVAM_TTS_MODEL=bulbul:v4-flash
SARVAM_TTS_SPEAKER=            # empty = model default; see docs for valid persona IDs
SARVAM_TTS_FALLBACK_MODEL=bulbul:v3
SARVAM_TTS_FALLBACK_SPEAKER=shubh
LOG_LEVEL=info
```

## 4. Sarvam API facts (checked 29 Nov 2026 — verify ⚠️ items)

All calls: base `https://api.sarvam.ai`, header `api-subscription-key: <key>`. One key covers everything.

**Speech-to-text** — `POST /speech-to-text`, `multipart/form-data`:
- fields: `file` (audio), `model=saaras:v4` (always set), `mode` ∈ `transcribe|translate|verbatim|translit|codemix` (use `codemix` by default: English words in Latin, Indic words in native script), optional `keyterms` = JSON array string of ≤50 terms.
- ⚠️ language hint field name (likely `language_code`, auto-detect if omitted/`unknown`) — check the API reference; if unsure, omit it and rely on auto-detect.
- response: `{ request_id, transcript, language_code, language_probability, ... }`.
- **Max 30 s audio on REST.** Cap recordings at 25 s in the UI. WebM/Opus from MediaRecorder is supported (also WAV, MP3, OGG...).
- keyterms to send: `["Aadhaar","Pincode","CPGRAMS","Telangana","Andhra Pradesh","Hanamkonda","Warangal","Hyderabad","Kazipet","Mandal","District","Gmail","email"]` (make it a list in `forms/cpgrams.py`, maybe add district names of the selected state, staying ≤50).

**Chat / LLM** — `POST /v1/chat/completions` (OpenAI-compatible request/response shape):
- `sarvam-105b-conversations`: reasoning always off, lowest latency, 32K context, **only on `/v1`**. Default.
- `sarvam-105b`: reasoning ON by default (`reasoning_effort` default `low`; reasoning tokens count against `max_tokens`). If used, send `reasoning_effort: null` ⚠️ (verify how to disable) and a generous `max_tokens`.
- `n` must be 1. Use `temperature` 0.1–0.2, `max_tokens` ~800.
- ⚠️ `response_format`/JSON mode support is NOT confirmed — do not rely on it. Instead: strict prompt + robust extraction (strip ``` fences, take the outermost `{...}`), pydantic validation, and **one retry** that includes the validation error. If still invalid, fall back to `rule_parser` and flag it in the debug panel.

**Text-to-speech** — `POST /text-to-speech`, JSON:
- fields: `text` (≤2,500 chars), `language_code` (e.g. `te-IN`, `hi-IN`, `en-IN`), `model` (`bulbul:v4-flash` or `bulbul:v3`), `speaker`, optional `pace` (0.5–2.0; use ~0.95 for read-backs), `speech_sample_rate` (default 22050), `output_audio_codec` (default wav).
- ⚠️ older docs mention `inputs`/`target_language_code`; current docs use `text`/`language_code`. Verify against the API reference.
- response: `{ request_id, audios: [<base64 wav>] }` → decode and return as `audio/wav` or pass base64 to the frontend.
- Speakers: v4-flash uses persona IDs like `name_lang_style` (default `shubh_enhi_ads`); v3 uses simple names (`shubh` default, `priya`, `ritu`, `simran`...). **v3 names are invalid on v4 and vice versa** — a mismatch returns 400 listing accepted speakers. Implement: try `SARVAM_TTS_MODEL` (+speaker if set), on 4xx/5xx log the error body and retry once with `SARVAM_TTS_FALLBACK_MODEL` + `SARVAM_TTS_FALLBACK_SPEAKER`; if that fails, return 503 and let the frontend use browser `speechSynthesis`.

Write a tiny script `backend/scripts/smoke_sarvam.py` that, if the key is set, calls each of the three APIs once with a tiny input and prints OK/FAIL + latency (never print the key). Tell me to run it as soon as Milestone 2 is done.

## 5. The form: CPGRAMS registration replica

Fields (match the real portal's labels and order; mark required with *):

| id | Label | Type | Rules |
|---|---|---|---|
| `name` | Name* | text | Title Case, Latin script, letters/spaces/dots only |
| `gender` | Gender* | radio | `Male` / `Female` / `Transgender` |
| `address` | Address* | textarea/text | Latin script, keep house numbers like `12-4-88` intact |
| `country` | Country* | select | default `India` (pre-selected) |
| `state` | State* | select | exact option text from list |
| `district` | District* | select (dependent) | options load only after state is chosen |
| `pincode` | Pincode* | text | exactly 6 digits, first digit 1–9 |
| `mobile` | Mobile Number* | text | exactly 10 digits, starts 6–9 (strip +91 / leading 0) |
| `phone` | Phone Number | text | optional, digits |
| `email` | E-mail Address | text | lowercase, valid email; spoken "at the rate"/"at" → `@`, "dot" → `.` |
| `captcha` | Security Code* | text + fake captcha image | **never filled by TalkFill**; human types it |

- Look and feel: plain, government-portal style (header bar, simple bordered form) so it's recognisably "a .gov.in form", plus TalkFill's voice panel on the side.
- **Dependent dropdown realism:** District options come from `GET /api/forms/cpgrams/districts?state=...` with an artificial 300–700 ms delay, so the fill engine must genuinely wait (poll until the option exists, timeout ~3 s) — exactly like the real AJAX portal.
- Data: `states_districts.json` with all states/UTs; **complete, correctly spelled district lists for Telangana (33 incl. Hanamkonda, Warangal, Hyderabad, Medchal–Malkajgiri, Ranga Reddy...) and Andhra Pradesh (26)**; at least major districts for Karnataka, Tamil Nadu, Maharashtra, Delhi, Uttar Pradesh. Use current official names.
- Submit button: disabled until the user has opened Review and typed the captcha. Clicking it shows "Prototype: in the real portal the citizen submits here. TalkFill never submits for you." No real network submission.

`GET /api/forms/cpgrams/schema` returns the field schema (ids, labels, type, required, options or options-endpoint, format rules) — the LLM prompt and the frontend both use it.

## 6. Voice flow & backend API

**Frontend loop:**
1. User picks language (Telugu `te-IN` default, Hindi `hi-IN`, English `en-IN`).
2. On load, TalkFill speaks a one-line intro in that language ("This is the CPGRAMS registration form. Hold the button and tell me your name, gender, address, state, district, pincode, mobile and email.").
3. **Hold-to-speak** (pointer down = record, up = stop; also Space bar). Show a live timer and level meter; auto-stop at 25 s. No open mic.
4. Send audio → `POST /api/voice/turn` (multipart: `audio`, `language`, `form_state` JSON of current values). Backend does STT → mapping → validation → read-back text → TTS, returns:
   ```json
   {
     "transcript": "...",
     "detected_language": "te-IN",
     "intent": "fill | correct | review | readback | clear | help | unknown",
     "actions": [{"field": "district", "op": "set", "value": "Hanamkonda"}],
     "rejected": [{"field": "pincode", "value": "50600", "reason": "must be 6 digits"}],
     "readback_text": "...",
     "readback_audio_b64": "...",   // null if TTS unavailable
     "missing_required": ["mobile"],
     "timings_ms": {"stt": 0, "llm": 0, "tts": 0, "total": 0},
     "engine": "sarvam | demo-rules | sarvam-fallback-rules"
   }
   ```
5. Frontend applies `actions` via `fillEngine` **in schema order** (state before district; wait for district options), flashes each changed field green for ~1.5 s, plays the audio (or `speechSynthesis` fallback), and logs everything in the debug panel.
6. Also expose `POST /api/voice/text-turn` (same pipeline but takes `transcript` text instead of audio) — used by Demo Mode, by tests, and by a small "type instead" box in the debug panel.

**Mapping rules (LLM system prompt must enforce these; validator double-checks):**
- Output ONLY JSON: `{"intent": ..., "actions": [...]}`; `op` ∈ `set|clear`. Only include fields the user actually mentioned in this turn. Never invent values. Never touch `captcha`.
- Self-corrections inside one utterance: last value wins ("Warangal nahi Hanamkonda", "వరంగల్... కాదు హన్మకొండ", "sorry, I mean...").
- Correction turns: given current `form_state`, change only the mentioned field(s).
- Values in official format: Latin script, Title Case names/places, transliterate Telugu/Hindi names (రమేష్ కుమార్ → Ramesh Kumar), spoken numbers → digits in any language ("nau aath chaar aath...", "తొమ్మిది ఎనిమిది...", "double five" → 55), gender words in te/hi/en → exact option.
- State/District: must be an exact option; backend fuzzy-matches (rapidfuzz, threshold ~85, also against common alternate spellings like Hanumakonda/Hanamkonda, Ranga Reddy/Rangareddy) and rejects non-matches with a reason.
- Put few-shot examples in the prompt: the Telugu utterance and the Hindi utterance from section 9, a correction turn, and a "review" turn.

**Read-back (deterministic, `readback.py`, not LLM):** templates for te-IN / hi-IN / en-IN that read the changed fields ("I filled: name Ramesh Kumar, district Hanamkonda, pincode 5 0 6 0 0 1. Is that correct?") — digits are spaced so TTS reads them one by one; emails spelled out for "@" and "."; rejected fields are mentioned with a short reason ("pincode needs 6 digits, please say it again"). The template field labels should be in the user's language; values stay as filled.

**Intents:** "review"/"రివ్యూ"/"check karo" → open ReviewModal (filled values + missing required, spoken summary). "Read back"/"repeat" → read all filled fields. "clear <field>" → clear it. "help" → spoken instructions.

**Demo Mode (no key):**
- Banner: "Demo Mode — SARVAM_API_KEY not set. Using browser speech + rule-based parser. Add a key to unlock Sarvam Indic voice."
- STT: Web Speech API (`webkitSpeechRecognition`, `lang` from picker, works in Chrome) → `/api/voice/text-turn`. If unsupported, show the "type instead" box and one-click **sample utterance buttons** (the section-9 utterances).
- Parser: `rule_parser.py` — regexes for pincode, mobile, email (incl. "at the rate", "dot"), gender keywords (te/hi/en), state/district fuzzy match against the lists, name after "naam"/"name"/"పేరు", address after "address"/"అడ్రస్"/"pata", correction pattern "X nahi/కాదు Y" → Y.
- TTS: browser `speechSynthesis` with the matching `lang` if a voice exists.
- `/api/health` returns `{"status":"ok","sarvam_key_set":bool,"models":{...}}` (never the key); the frontend uses it to choose mode.

**Resilience:** all Sarvam calls via one shared `httpx.AsyncClient`, timeouts (STT 20 s, LLM 20 s, TTS 15 s), one retry on 429/5xx, clear error messages surfaced to the UI ("Sarvam STT failed: 401 — check your key"). If a Sarvam step fails mid-turn, fall back per step (rules parser / browser TTS) and mark `engine` accordingly — the demo must never dead-end.

## 7. Quality bar

- `pytest` tests (no network; mock Sarvam) covering: number normalization (en/hi/te words, "double", "triple"), email normalization, mobile/pincode validation, district fuzzy matching, self-correction handling in `rule_parser`, LLM JSON extraction from messy output (fences, prose around JSON), and the full `/api/voice/text-turn` pipeline on the two section-9 utterances in Demo Mode → expected values.
- Frontend: `npm run build` must pass with TypeScript strict mode; no console errors on load.
- Accessibility: big mic button, keyboard (Space) support, visible focus, high contrast, `aria-live` region announcing filled fields.
- Run `ruff` (or flake8) on the backend if quick.

## 8. Milestones (commit after each)

- **M0 — Setup:** `git init`, `.gitignore`, `CLAUDE.md`, `docs/SPEC.md`, skeleton folders. Commit.
- **M1 — Runs with zero keys:** FastAPI `/api/health` + schema + districts endpoints; React app showing the CPGRAMS replica form + voice panel + Demo Mode banner; docker-compose with nginx proxy. **Check:** delete/rename any `.env`, run `docker compose up --build -d`, `curl -f localhost:8000/api/health`, `curl -f localhost:5173/` and `curl -f localhost:5173/api/health`, then `docker compose down`. Commit.
- **M2 — Text pipeline:** normalize/validate/rule_parser/readback + `/api/voice/text-turn` + fillEngine applying actions with green flash + dependent-dropdown wait + debug panel + sample utterance buttons + tests passing. Commit. Ask me to run `smoke_sarvam.py` with my key.
- **M3 — Sarvam voice:** recorder + `/api/voice/turn` with saaras:v4 → sarvam-105b-conversations (with fallback to rules) → bulbul TTS (with fallbacks) + audio playback + Web Speech fallback in Demo Mode. Commit. Tell me exactly what to test by voice.
- **M4 — Corrections & review gate:** correction turns using form_state, review/readback/clear/help intents, ReviewModal with spoken summary, captcha + submit gating. Commit.
- **M5 — Polish & docs:** README (see below), `docs/DEMO_SCRIPT.md` (a ≤3-minute shot list for the video: problem in 15 s → Telugu fill → spoken read-back → spoken correction → review gate → Demo Mode/zero-key mention → architecture), final clean-clone check: `git clone` into a temp dir, `docker compose up --build` with no `.env`, verify main screen. Commit.

## 9. Demo utterances (use in tests, sample buttons, and few-shot prompts)

- Telugu (te-IN): "నా పేరు రమేష్ కుమార్, జెండర్ మేల్, అడ్రస్ 12-4-88 కాజీపేట, స్టేట్ తెలంగాణ, డిస్ట్రిక్ట్ వరంగల్... కాదు హన్మకొండ, పిన్ కోడ్ 506001, మొబైల్ నంబర్ 9848012345, ఈమెయిల్ ramesh.kumar@example.com."
- Hindi/Hinglish (hi-IN): "Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, email ramesh.kumar@example.com."
- Correction: "District Warangal nahi, Hanamkonda" / "పిన్ కోడ్ తప్పు, 506002"
- Expected fill: Name `Ramesh Kumar`, Gender `Male`, Address `12-4-88 Kazipet`, Country `India`, State `Telangana`, District `Hanamkonda`, Pincode `506001`, Mobile `9848012345`, Email `ramesh.kumar@example.com`.

## 10. README.md must include

Project pitch (2–3 lines) · theme · problem · how it works (pipeline diagram in text/mermaid) · **Quick start:** `cp .env.example .env` (optional) → `docker compose up --build` → open `http://localhost:5173` · Demo Mode vs Sarvam mode · environment variables table · Sarvam models used and why · guardrails (no auto-submit, no CAPTCHA, human review, no data stored — audio is processed in memory and not persisted) · project structure · running tests · limitations · roadmap (Chrome extension for live pgportal.gov.in, more forms like CEIR/RTI, more languages, CSC operator mode) · "Built with voice-driven development using Wispr Flow" note · team. Microphone note: browsers allow mic only on `localhost` or HTTPS.

Start now with M0, then M1.

---

## Round-2 addendum (30 Nov 2026) — Sarvam assist turn

Decided with the team: keep the React replica + fixed CPGRAMS schema for now (Chrome extension later); no key → Demo Mode exactly as before; M4/M5 left open. New behaviour comes from one Sarvam endpoint. Choices are logged in `docs/DECISIONS.md` #28–37.

### Step endpoints (preferred) — the frontend calls them in order

| Endpoint | Body | Returns | No key | Sarvam fails |
|---|---|---|---|---|
| `POST /api/stt` | multipart: `audio`, `language` (`auto`/code), optional `state` (keyterms) | `{transcript, language, language_probability, model, timings_ms:{stt}}` | 503 `{"error":"sarvam_key_not_set"}` | 502 `{"error","step"}` |
| `POST /api/brain` | JSON: `transcript, language, page_context{url,title,text,fields}, form_state, history` (last 3) | `{transcript, intent, actions, rejected, reply_text, reply_source, language, missing_required, engine, model, timings_ms:{llm,brain}, notes}` | rule parser (`engine: demo-rules`) | rule parser (`engine: sarvam-fallback-rules`) |
| `POST /api/tts` | JSON: `text, language` | `{audio_b64, model, language, timings_ms:{tts}}` | 503 (browser voice) | 502 after v4-flash → v3 |

`intent` ∈ fill · correct · question · clarify · review · readback · help. Code: `backend/app/services.py`.

### `POST /api/assist/turn` (multipart/form-data, backward compatible: chains stt → brain → tts) — needs `SARVAM_API_KEY`, else 503

| Field | Type | Notes |
|---|---|---|
| `audio` | file, optional | WebM/Opus (MP4 on Safari), ≤25 s, ≤5 MB |
| `transcript` | text, optional | Typed text instead of audio (one of the two is required) |
| `language` | text | `auto` (detect every turn) or `te-IN` / `hi-IN` / `en-IN` / other Indic codes as an override |
| `page` | JSON | `{url, title, text, fields: [{key, label, type, required, format?, options?, value}]}` — captcha never sent |
| `history` | JSON | Last 3 turns `[{user, reply}]` |
| `speak` | bool, default true | `false` skips TTS |

Response:
```json
{
  "transcript": "...", "detected_language": "te-IN | null", "reply_language": "te-IN",
  "intent": "fill|correct|review|readback|clear|help|answer|clarify|unknown",
  "actions": [{"field": "district", "op": "set", "value": "Hanamkonda"}],
  "rejected": [{"field": "pincode", "value": "50600", "reason": "must be 6 digits", "code": "digits6"}],
  "missing_required": ["mobile"],
  "reply_text": "...", "reply_source": "template | llm",
  "reply_audio_b64": "<wav base64> | null", "tts_model": "bulbul:v4-flash | bulbul:v3 | null",
  "timings_ms": {"stt": 0, "llm": 0, "tts": 0, "total": 0},
  "engine": "sarvam | sarvam-fallback-rules", "error": "string | null", "notes": []
}
```

### Pipeline (`backend/app/assist.py`)
1. **STT** (`sarvam/stt.py`): `saaras:v4`, mode `codemix`, `language_code` = override or `unknown`, keyterms from the form. Failure → spoken "try again or type", turn ends, `error` set.
2. **Reply language**: override → STT `language_code` → guess from typed text (script, Hinglish words).
3. **Brain** (`parse/brain.py`): `sarvam-105b`, thinking off (`reasoning_effort: null`), system prompt with intents, format rules, few-shots (Telugu fill, Hinglish fill, correction, review, answer, clarify); user message carries page title/URL/text (≤8,000 chars, numbers masked), fields with current values/options, last 3 turns, reply language. Output `{"intent","actions","reply"}`; invalid JSON → one retry quoting the error → rule parser.
4. **Validate** (`parse/validate.py`): same rules as Demo Mode; only fields present on the page; captcha always rejected.
5. **Reply**: templates for form intents (te/hi/en); LLM `reply` for answer/clarify (fallback: "I can only answer questions about this page").
6. **TTS** (`sarvam/tts.py`): `bulbul:v4-flash` → `bulbul:v3`/`shubh` → `null` (frontend uses the browser voice).

### Frontend
- Sarvam mode: hold-to-speak records with `audio/recorder.ts` and posts to `/api/assist/turn`; picker adds **Auto**; typed text and sample buttons also go to the assist turn; Sarvam audio plays, else browser voice; reply shown under the mic.
- `pageContext.ts` reads fields/options/values from the DOM plus the `Instructions` panel text (facts from pgportal.gov.in only).
- Demo Mode unchanged (`/api/voice/text-turn`).

### Not built yet / open
Free-text "formal English" rewrite (no description field on this form), M4 review modal, M5 docs/video, extension changes, live-key model check (`backend/scripts/smoke_sarvam.py`).
