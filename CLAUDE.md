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
- Prefer simple working code; commit after each milestone; log choices in DECISIONS.md.

**Milestones:**
- M0 Setup — ✅ done
- M1 Runs with zero keys (health/schema/districts API, replica form, Demo banner, compose+nginx) — ✅ done
- M2 Text pipeline (normalize/validate/rule_parser/readback, /api/voice/text-turn, fillEngine, debug panel, tests) — ✅ done (+ browser Web Speech STT pulled forward from M3)
- M3 Sarvam voice — ✅ done as `/api/assist/turn` (recorder + page context + history → STT → brain → validate → reply → TTS, all with fallbacks); see SPEC "Round-2 addendum". Live-key check pending (run `scripts/smoke_sarvam.py`).
- M3b Live extension (MV3 side panel, DOM inspect, Select2 fill on CPGRAMS Registration) — ✅ scaffolded
- M4 Corrections & review gate (intents, ReviewModal, captcha+submit gating) — thin
- M5 Polish & docs (README, DEMO_SCRIPT, clean-clone check) — README started

**Status notes:** Dev machine: Docker CLI at /Applications/Docker.app/Contents/Resources/bin (not on default PATH), Python 3.12 venv at `backend/.venv`. Backend: `.venv/bin/pytest` (107 tests, Sarvam mocked) / `.venv/bin/ruff check .`. Frontend: `npm run build`. Two turn endpoints: `/api/voice/text-turn` (no key, rule parser, Demo Mode) and `/api/assist/turn` (Sarvam; 503 without key). Templates speak fill/correct/review replies; LLM text only for answer/clarify (or languages without templates). `SARVAM_BASE_URL` env can point the backend at a local mock for testing. Extension (teammate) still uses text-turn; Hanamkonda→Hanumakonda mapping lives in `extension/mapping.js`. Open points (M4/M5, extension fixes, live-key model check) parked.
