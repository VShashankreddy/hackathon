# TalkFill — working notes for Claude Code

Full brief: `docs/SPEC.md` (read it before big changes). Decisions log: `docs/DECISIONS.md`.

**Product:** Voice-first filler for Indian gov forms (Scaler × Wispr hackathon, deadline 30 Nov 2026 23:59 IST). User speaks Telugu / Hindi / code-mixed → STT (saaras:v4) → brain LLM (sarvam-105b, thinking off) decides fill vs answer → fields filled visibly → spoken read-back (bulbul TTS) → spoken corrections → review gate. Vision model reserved: gemma4. Target: replica of CPGRAMS registration form.

**Architecture:** `backend/` FastAPI (Python 3.12, httpx, pydantic v2, rapidfuzz, pytest) on :8000. `frontend/` React+TS+Vite+Tailwind, served by nginx (host :5173) which proxies `/api/*` → backend. `extension/` MV3 side panel for live `pgportal.gov.in` (DOM inspect + Select2-aware fill → same `/api/voice/text-turn`). Replica fill: `frontend/src/fill/fillEngine.ts`; live fill: `extension/fillLive.js`.

**Hard rules:**
- Never hardcode/commit/log `SARVAM_API_KEY`; it lives only in git-ignored `.env`.
- `docker compose up --build` must work with NO `.env` → Demo Mode (browser speech + rule parser + browser TTS).
- Frontend uses relative `/api/...` URLs only.
- TalkFill never clicks final Submit and never fills/solves the CAPTCHA.
- Every Sarvam step must fall back gracefully (rules parser / browser TTS); demo never dead-ends.
- Prefer simple working code; log choices in DECISIONS.md.
- **Never run `git add`, `git commit` or `git push`** (this overrides the brief's "commit after each milestone"). The user does all git writes; leave changes in the working tree and suggest a commit message.

**Milestones:**
- M0 Setup — ✅ done
- M1 Runs with zero keys (health/schema/districts API, replica form, Demo banner, compose+nginx) — ✅ done
- M2 Text pipeline (normalize/validate/rule_parser/readback, /api/voice/text-turn, fillEngine, debug panel, tests) — ✅ done (+ browser Web Speech STT pulled forward from M3)
- M3 Sarvam voice — ✅ done, split into three steps the frontend calls in order: `POST /api/stt` → `POST /api/brain` → `POST /api/tts` (services.py: `stt()`, `brain()`, `tts()`). `/api/assist/turn` chains them (back-compat); `/api/voice/text-turn` unchanged. Smoke test with the real key passed 30 Nov (`/v1` + `reasoning_effort: null`, LLM 1.2 s, 7/7 fields).
- M3b Live extension (MV3 side panel, DOM inspect, Select2 fill on CPGRAMS Registration) — ✅ scaffolded
- M4 Corrections & review gate (intents, ReviewModal, captcha+submit gating) — thin
- M5 Polish & docs (README, DEMO_SCRIPT, clean-clone check) — README started

**Status notes:** Dev machine: Docker CLI at /Applications/Docker.app/Contents/Resources/bin (not on default PATH), Python 3.12 venv at `backend/.venv`. Backend: `.venv/bin/pytest` (133 tests, Sarvam mocked via `app/tests/conftest.py` `fake` fixture) / `.venv/bin/ruff check .`. Frontend: `npm run build`. `/api/brain` works without a key (rule parser, engine `demo-rules`), so Demo Mode also goes Chrome speech → /api/brain → browser voice; `/api/stt` and `/api/tts` return 503 `{"error":"sarvam_key_not_set"}` without a key, 502 on Sarvam failure. Brain intents: fill | correct | question | clarify | review | readback | help (clear → correct). Templates speak fill/correct/review replies; LLM text only for question/clarify ("I don't know from this page" otherwise). `SARVAM_BASE_URL` env points the backend at a mock for testing. **Extension:** `sidepanel.js` now uses `/api/brain` + `/api/tts` (browser voice fallback) but still Chrome speech recognition for the mic — switching it to `/api/stt` needs MediaRecorder in the side panel and a live-portal test (not done). Hanamkonda→Hanumakonda mapping lives in `extension/mapping.js`. Open: M4/M5, extension Country-reset fix, free-text rewrite.
