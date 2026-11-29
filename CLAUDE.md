# TalkFill — working notes for Claude Code

Full brief: `docs/SPEC.md` (read it before big changes). Decisions log: `docs/DECISIONS.md`.

**Product:** Voice-first filler for Indian gov forms (Scaler × Wispr hackathon, deadline 30 Nov 2026 23:59 IST). User speaks Telugu / Hindi / code-mixed → STT (Sarvam saaras:v4) → LLM mapping (sarvam-105b-conversations) → fields filled visibly → spoken read-back (bulbul TTS) → spoken corrections → review gate. Target: replica of CPGRAMS registration form.

**Architecture:** `backend/` FastAPI (Python 3.12, httpx, pydantic v2, rapidfuzz, pytest) on :8000. `frontend/` React+TS+Vite+Tailwind, served by nginx (host :5173) which proxies `/api/*` → backend. Fill logic lives in framework-agnostic `frontend/src/fill/fillEngine.ts` (DOM selectors + native events) so it can be reused in a future Chrome extension.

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
- M3 Sarvam voice (recorder, /api/voice/turn, STT→LLM→TTS with fallbacks) — ⏭ next
- M4 Corrections & review gate (intents, ReviewModal, captcha+submit gating)
- M5 Polish & docs (README, DEMO_SCRIPT, clean-clone check)

**Status notes:** Docker CLI at /Applications/Docker.app/Contents/Resources/bin (not on default PATH). Backend: `cd backend && .venv/bin/pytest` (81 tests) / `.venv/bin/ruff check .`. Frontend: TS 7, Vite 8, Tailwind 4, React 19; `npm run build`. Pipeline lives in `backend/app/pipeline.py` (rules only so far); `llm_mapper.py` has JSON extraction but no Sarvam call yet. Sarvam API fields verified 29 Nov 2026 (see DECISIONS #14). Review button runs a "review" text turn and unlocks Submit; real ReviewModal is M4.
