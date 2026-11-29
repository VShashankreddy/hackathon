# Decisions log

Short record of choices made without asking, so they can be revisited.  
**Validation expectations** for each area are in [What to validate](#what-to-validate) below.

| # | Milestone | Decision | Why |
|---|---|---|---|
| 1 | M0 | Default git branch `main`. | Convention. |
| 2 | M1 | Backend deps via pinned `requirements.txt` (not pyproject). | Simplest Docker build. |
| 3 | M1 | District data at `backend/app/forms/data/states_districts.json`, with an `aliases` map for alternate spellings. | Keeps form data next to the form schema; aliases feed M2 fuzzy matching. |
| 4 | M1 | Artificial 300–700 ms delay lives only in the districts API, not in the frontend. | Mimics the real AJAX portal; fill engine must genuinely wait. |
| 5 | M1 | Captcha is a client-side canvas with random text; not validated server-side. | Prototype — there is no real submission. |
| 6 | M1 | Backend healthcheck uses `python -c urllib` (no curl in slim image). | Avoid extra apt layer. |
| 7 | M1 | Telangana option text uses ASCII hyphen: `Medchal-Malkajgiri` (spec shows en-dash). | Easier matching/typing; alias covers "medchal malkajgiri". |
| 8 | M1 | Andhra Pradesh kept at the 26 districts of the 2022 reorganisation, as the spec requires; Anantapur listed as official `Ananthapuramu` and Kadapa as `YSR Kadapa`, with aliases. | Spec says 26. Revisit if newer districts must be included. |
| 9 | M1 | Karnataka: `Ramanagara` listed as `Bengaluru South` (renamed 2025), alias kept. Delhi: the 11 revenue districts. | Current official names. |
| 10 | M1 | Full district lists for TS, AP, KA, TN, MH, DL, UP, KL + small UTs; major districts only for the rest (`complete` key in JSON says which). | Spec minimum, plus cheap extras. |
| 11 | M1 | Frontend stack is the current npm releases: React 19, Vite 8, TypeScript 7, Tailwind 4 (`@tailwindcss/vite`). Docker build uses `node:24-alpine` (matches local Node 24). | Latest stable at build time. |
| 12 | M1 | Header says "Prototype replica — not the official portal". | Recognisably gov-style without passing as the real site. |
| 13 | M1 | `GET /api/forms/cpgrams/states` added; districts endpoint takes `delay=false` for tests. | Schema references an options endpoint for state; tests stay fast. |
| 14 | M2 | Sarvam docs verified 29 Nov 2026: STT fields `file`, `model`, `mode`, `language_code` (`unknown` = auto-detect), `keyterms` (JSON array string, ≤50, saaras:v4 only); response `transcript`, `language_code`. Chat `/v1/chat/completions` with `api-subscription-key`; `reasoning_effort: null` disables reasoning; `response_format` json_object IS supported (we still keep robust extraction). TTS: `text`, `language_code`, `model`, `speaker`, `pace`; response `audios[0]` base64 WAV. v4-flash default speaker `shubh_enhi_ads`, v3 default `shubh`. | Rule 4 of the brief. |
| 15 | M2 | Browser Web Speech recognition moved forward from M3 into M2 (user request) so the mic works in Demo Mode now. | Lets the user test by voice a milestone earlier. |
| 16 | M2 | Rule parser segments text at spoken field keywords (en/hi/te, Latin + native script); self-correction = text after the last marker (nahi/नहीं/కాదు/sorry/wrong/తప్పు…). | Simple, deterministic, covers the demo utterances. |
| 17 | M2 | Indic → Latin via a small Telugu/Devanagari transliterator + lexicon for known names/places (e.g. కాజీపేట → Kazipet). Hindi drops the final schwa, Telugu keeps it. | Demo Mode must fill Telugu/Hindi script without an LLM. |
| 18 | M2 | Fuzzy place matching: exact → alias → rapidfuzz `ratio` ≥ 85 (also trying v↔w swap), over the whole phrase and 1–3 word windows. | Handles Varangal/Warangal, filler words. |
| 19 | M2 | `missing_required` excludes captcha (TalkFill never fills it); captcha actions are always rejected. | Human-in-the-loop guarantee. |
| 20 | M2 | Read-back speech does not block the next turn; browser TTS has a timeout safety net. | Chrome sometimes never fires `onend`. |
| 21 | M2 | `text-turn` takes JSON `{transcript, language, form_state}`. | Simplest for tests + typed input. |
| 22 | M3 | Default stack: STT `saaras:v4`, LLM `glm5.3-flash` via `/v2/chat/completions` with `reasoning_effort=low`, vision `gemma4`, TTS `bulbul:v4-flash` (+ `bulbul:v3` fallback). | User-chosen Token Factory models; low effort to conserve credits (glm always thinks; cannot disable). |
| 23 | M3b | Round-2 scope: Docker **replica** for zero-key grading + Chrome extension for **live** CPGRAMS demo. Vision/search/LLM audit deferred. | Live demo credibility without failing compose-without-keys. |
| 24 | M3b | Live portal field map: `Name`, `Sex` (M/F/O), `Address1`, Select2 `Country`/`State`/`District`, `MobileNo`, `EmailAddress`; fill via jQuery `.val().trigger('change')` + 400 ms after state. | Inspected live DOM 29 Nov 2026; Select2 hides native `<select>`. |
| 25 | M3b | CORS `allow_origin_regex=chrome-extension://.*` so the side panel can call `:8000`. | Extension is not same-origin with the API. |
| 26 | M3b | Replica district canonical stays `Hanamkonda`; live spelling `Hanumakonda` is mapped only in `extension/mapping.js`. | Avoid breaking Demo Mode select options. |
| 27 | M3b | Live fill defaults `country=India` when the utterance omits it. | CPGRAMS Registration almost always uses India; reduces false `missing_required`. |

---

## What to validate

Checklist for developers, friends doing a clean clone, and pre-submission. Mirror of the README “Validation checklist,” with expected results.

### 1. Zero-key Docker (grading hard gate)

| Step | Command / action | Expected |
|---|---|---|
| Clean tree | Clone; ensure **no** `.env` | App still starts |
| Compose | `docker compose up --build` | `backend` healthy; `frontend` on host **5173** |
| UI | Open `http://localhost:5173` | CPGRAMS replica + Demo Mode banner — not default nginx |
| Health | `curl -s localhost:8000/api/health` | `status=ok`, `sarvam_key_set=false`, **no** API key string in JSON |
| Schema | `curl -s localhost:8000/api/forms/cpgrams/schema` | Fields include name…captcha; `auto_fill: false` on captcha |
| Fill | Sample / typed Hindi or Telugu demo utterance | Name, gender, state→district fill; green flash; captcha empty |

**Fail if:** compose requires `.env`; UI is blank/default page; health leaks secrets; captcha is auto-filled.

### 2. Backend unit tests

```bash
cd backend && .venv/bin/pytest && .venv/bin/ruff check .
```

| Area | What “good” looks like |
|---|---|
| Normalize / rule_parser | Demo utterances → expected actions + self-correction (Warangal nahi Hanamkonda) |
| Validate | Bad pincode/mobile/email rejected; captcha actions rejected |
| text-turn API | Intent, actions, `missing_required`, readback text; engine `demo-rules` without key |
| Health | Models dict present; key never in response |

### 3. Optional Sarvam smoke (keyed machine only)

```bash
# with .env present locally — never commit it
cd backend && .venv/bin/python scripts/smoke_sarvam.py
```

| Check | Expected |
|---|---|
| TTS `bulbul:v4-flash` | HTTP 200 + audio bytes (or fallback `bulbul:v3`) |
| STT `saaras:v4` | Transcript returned |
| LLM `glm5.3-flash` via `/v2/chat/completions` | JSON-ish content; use `reasoning_effort=low` |

**Fail if:** script prints the API key; process crashes with no Demo fallback path documented.

### 4. Live extension (demo / video)

| Step | Expected |
|---|---|
| Load unpacked `extension/` | Side panel opens from toolbar |
| Tab = `pgportal.gov.in/Registration` | **Inspect** shows fields + `select2: true` |
| Text turn (demo utterance) | Live fields populate; State Telangana → District **Hanumakonda**; Captcha blank |
| Mic permission tab | Once granted, hold-to-speak works in panel (Chrome) |
| Guardrail | TalkFill never clicks Submit |

**Note:** Portal may show “cannot register with this mobile” for fake numbers — acceptable; we do not submit.

### 5. Repo / submission hygiene

| Check | Expected |
|---|---|
| `git status` / PR diff | No `.env`, no keys, no `node_modules` / `.venv` |
| `.env.example` | Placeholders + comments only |
| GitHub visibility | **Public** |
| README | Stranger can follow Quick start |
| Video ≤ 3 min | Shows working fill + human gate at captcha |
| Pitch PDF | Problem/solution, users/scale, dependencies + if-costly plan, launch |

### 6. Explicitly not required this round (do not block submit)

- `/api/voice/turn` full Sarvam audio pipeline wired in UI  
- Vision (`gemma4`) screen understanding  
- Chrome extension on portals other than CPGRAMS Registration  
- Web-search Q&A about schemes  
- Hosted public live URL  

---

## Round-2 vs later (scope lock)

| In Round 2 | Later rounds |
|---|---|
| Docker replica, zero-key Demo Mode | Richer Sarvam voice turn UX |
| `text-turn` + rule parser (+ LLM when keyed, when wired) | Full requirement LLM auditor |
| Thin MV3 extension, DOM/Select2 awareness on CPGRAMS | Multi-portal + vision fallback |
| Read-back via browser TTS (Bulbul when available) | Form Q&A + internet search |
| Human captcha + submit | CSC operator workflows |

---

## Revisit triggers

- Live CPGRAMS renames fields or drops Select2 → update `extension/mapping.js` + `fillLive.js`  
- Sarvam moves `glm5.3-flash` off `/v2` → update `config.chat_completions_path` + smoke script  
- Judges’ Docker host has no Compose v2 → document `docker-compose` alias in README  
