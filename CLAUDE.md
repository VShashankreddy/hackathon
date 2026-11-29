# TalkFill — working notes for Claude Code

Full brief: `docs/SPEC.md` (read it before big changes). Decisions log: `docs/DECISIONS.md`.

**Product:** Voice-first filler for Indian gov forms (Scaler × Wispr hackathon, deadline 30 Nov 2026 23:59 IST). User speaks Telugu / Hindi / code-mixed → STT (saaras:v4) → LLM mapping (glm5.3-flash on /v2, reasoning_effort=low) → fields filled visibly → spoken read-back (bulbul TTS) → spoken corrections → review gate. Vision model reserved: gemma4. Target: replica of CPGRAMS registration form.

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
- M3 Sarvam voice (recorder, /api/voice/turn, STT→LLM→TTS with fallbacks) — ⏭ next (smoke OK for glm5.3-flash)
- M3b Live extension (MV3 side panel, DOM inspect, Select2 fill on CPGRAMS Registration) — ✅ scaffolded
- M4 Corrections & review gate (intents, ReviewModal, captcha+submit gating) — thin
- M5 Polish & docs (README, DEMO_SCRIPT, clean-clone check) — README started

**Status notes:** Docker Desktop CLI **not installed** on this machine right now — verify compose on a machine that has it before submit. Backend local: `cd backend && .venv/bin/uvicorn app.main:app --reload --port 8000` (Py3.9 needs `eval_type_backport`). Pipeline is rules-only so far; Sarvam clients not wired into `/api/voice/turn` yet. Extension maps logical fields → live names (`Sex` M/F/O, `Address1`, Select2 State/District); Hanamkonda→Hanumakonda in extension only.
