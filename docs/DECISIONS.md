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
| 26 | M3b | Replica district canonical stays `Hanamkonda`; live spelling `Hanumakonda` is mapped only in the extension (`extension/fillAny.js` since v2; was `mapping.js`). | Avoid breaking Demo Mode select options. |
| 27 | M3b | Live fill defaults `country=India` when the utterance omits it. | CPGRAMS Registration almost always uses India; reduces false `missing_required`. |

| 28 | R2 | LLM is `sarvam-105b` with thinking off (supersedes #22's glm5.3-flash). Default route `/v1`; `SARVAM_LLM_PATH` overrides; `SARVAM_LLM_REASONING_EFFORT=none` is sent as JSON `null`. | User's plan. Docs conflict on null vs `"none"` and on route, so the smoke script tests all variants. |
| 29 | R2 | One Sarvam endpoint `/api/assist/turn` (multipart: audio or transcript, language `auto`/code, page JSON, last-3-turn history) replaces the planned `/api/voice/turn`. `/api/voice/text-turn` stays for Demo Mode. | Same contract later serves the Chrome extension. |
| 30 | R2 | Spoken replies: templates (`readback.py`) for fill/correct/review/readback/clear/help in te/hi/en; LLM text only for answer/clarify, or for languages without templates. | Read-back must match the validated values exactly. |
| 31 | R2 | Reply language = manual override, else STT `language_code`, else script/Hinglish-word guess on typed text. | Auto-detect with an escape hatch. |
| 32 | R2 | Page context is read from the DOM (`pageContext.ts`): field options as shown (e.g. loaded districts), current values, and `[data-talkfill-page-text]` text. Captcha/password/OTP/Aadhaar fields are dropped; Aadhaar- and mobile-like numbers in page text are masked server-side. | Mirrors what the extension's page reader will do. |
| 33 | R2 | Answers are grounded in an Instructions panel built only from facts on pgportal.gov.in (home, FAQ, About, Contact; read 30 Nov 2026). OTP/login-ID details were not on those pages, so they are left out. Unanswerable → fixed "I can only answer about this page". | No invented government facts. |
| 34 | R2 | Demo Mode questions (no key) get "Questions need the Sarvam key; I can still fill the form." | Rule parser can't answer. |
| 35 | R2 | Fallbacks: STT error → spoken "try again or type" (turn ends); LLM HTTP error or bad JSON twice → rule parser (`engine: sarvam-fallback-rules`); TTS error → bulbul:v3 → browser voice. | Demo never dead-ends. |
| 36 | R2 | Free-text "formal English" rewrite not built: the registration form has no description field. | Revisit with a grievance page / extension. |
| 37 | R2 | `SARVAM_BASE_URL` env (default api.sarvam.ai) lets tests / local demos point at a mock. | E2E-tested the Sarvam path without a key. |

| 38 | R2 | Smoke test with the real key (30 Nov): `sarvam-105b` via `/v1/chat/completions` + `reasoning_effort: null` works — 1.2 s, no thinking tokens, 7/7 demo fields. Kept as default; no override needed. | Measured, not guessed. |
| 39 | R2 | Pipeline split into `POST /api/stt`, `/api/brain`, `/api/tts` (services `stt()`, `brain()`, `tts()`); frontend chains them so the transcript shows, fields fill and the reply text appears before TTS audio is ready. `/api/assist/turn` stays as a wrapper. | Lower perceived latency; each step testable and replaceable. |
| 40 | R2 | `/api/brain` is ONE LLM call returning intent + actions + reply; no separate intent classifier. Without a key it runs the rule parser (Demo Mode uses it too). | One round-trip; Demo Mode on the same path. |
| 41 | R2 | Public brain intents: fill, correct, question, clarify, review, readback, help. LLM "answer" → question; "clear" → correct (actions carry `op: "clear"`); nothing usable → clarify. A turn whose values are all rejected stays fill/correct so the rejection reason is read back. | Spec's intent list without losing clear/reject behaviour. |
| 42 | R2 | Question replies must come from page/instructions text; otherwise "I don't know from this page" (te/hi/en). The few-shot example now uses the page's fee fact instead of OTP (OTP not confirmed on pgportal). | No invented facts. |
| 43 | R2 | Error shapes: no key → 503 `{"error":"sarvam_key_not_set"}`; Sarvam failure → 502 `{"error": "<readable reason>", "step"}`. Brain never 503s. Frontend: STT failure → spoken "try again or type"; TTS failure/503 → browser voice. | Matches the brief; demo never dead-ends. |
| 44 | R2 | `form_state` sent to `/api/brain` overrides page field values, and the prompt shows those merged values (a test caught the prompt showing stale page values). captcha/OTP/password/Aadhaar keys are stripped from page_context and form_state and never returned. | Corrections need the real current values. |
| 45 | R2 | Extension: `/api/brain` + `/api/tts` wired; mic still Chrome speech recognition. `/api/stt` in the side panel deferred (needs MediaRecorder + live-portal test). | Within the 45-min budget without shipping untested audio code. |
| 46 | R2 | `POST /api/vision` sends a screenshot to gemma4 as a base64 data URI (no `reasoning_effort`) and returns a cleaned `page_context`. `/api/brain` fills any form via `validate_page_actions`; CPGRAMS ids still go through `validate_actions`. Read-back uses the field key when there is no CPGRAMS label. | The vision model was unused, and the brain could only fill the CPGRAMS schema. |
| 47 | R2 | Extension reads any http(s) form: **Read screen** screenshots the tab and injects `pageReader.js`, `fillAny.js`, `content.js` on demand (`<all_urls>` plus localhost:8000). Later turns reuse that screen read. Select2 is written in the page world from the service worker. No captcha, password, OTP, Aadhaar, or Submit. No key → 503, DOM field list only. | Static content scripts and a CPGRAMS-only map could not cover other .gov.in forms. |
| 48 | R2 | Extension v2 (`docs/extension-v2-design.md`): same pipeline as the replica — MediaRecorder → 16 kHz WAV → `/api/stt` (auto) → `/api/brain` → fill → `/api/tts`. Chrome speech recognition only in Demo Mode, labelled "browser speech (Google)". Recorder copied into `extension/lib/audio.js` (no build step). | Replica parity; Load unpacked keeps working without npm. |
| 49 | R2 | Any language end to end: template replies outside te/hi/en are built in English and translated by `sarvam-105b` (`services.localize`); every read-back value must appear unchanged or English is used. Form-intent replies always come from templates (the LLM's own fill reply is ignored). `normalize.translit` extended to all Indic blocks (shared ISCII layout, Malayalam chillu). | Users speak more than te/hi/en; fill read-backs fell back to English and Tamil names were filled in Tamil script. |
| 50 | R2 | `POST /api/readback`: after a partly failed extension fill, a template reply that reads back only what was set and says which fields could not be set (codes `option_unavailable`, `field_not_found`, `forbidden`, `not_applied`, `page_unreachable`). No LLM except translation; no key needed. | Never speak a reply that claims a field the page refused; a second brain call would re-run the LLM and could change actions. |
| 51 | R2 | Extension reads the page automatically (panel open, tab switch, navigation, debounced MutationObserver signature); no Read screen gate, no 8 s poll. Screenshot vision is opt-in, sensitive fields and captcha images blurred first, DOM kept on any vision error. Element registry `Map<key, Element[]>` rebuilt every read; Select2 detected at fill time. | Fewer clicks; a WeakRef to the array could be collected mid-fill; Select2 is often initialised late. |
| 52 | R2 | Sensitive words shared by backend and extension (`backend/app/sensitive.py` ⇄ `extension/lib/sensitive.js`), names normalised (camelCase/underscores). "Pin Code"/"Pincode"/"Postal" allowed; bare PIN / mPIN / UPI PIN / ATM PIN blocked; `\botp` so "footpath" is allowed. Keep `<all_urls>`; no hosted backend; `data-talkfill-key` stamping OK (Phase 3); iframes in v2.1. | Old `\bpin\b` dropped "Pin Code" fields; old `otp` matched inside words. Decisions recorded 7 Dec 2026. |
| 53 | R2 | Page reader label order: aria-labelledby (all ids, "*" and generic text dropped) → aria-label → label[for] → wrapping label → the question container's heading (Google Forms `[role=listitem]` → `[role=heading]`) → table-row label → title → nearby text → placeholder last. Generic text ("Your answer", "Choose", "-- Select --", Hindi/Telugu equivalents) is never a label. Duplicate labels get "(question N)". | Google Forms labelled Address / Comments "Your answer"; the AI then said there was no address field. |
| 54 | R2 | ARIA choice widgets (role=radio / checkbox / listbox) are read as radio / checkbox (options, comma-joined value) / select and filled by clicking, verified via aria-checked / aria-selected. Google Forms keys are the hidden `entry.<id>` names. Form-builder editors (Google Forms /edit, Microsoft Forms design, Jotform build, Typeform admin) are not read: "This is the form editor. Open Preview to fill it." | Google Forms has no native choice inputs; the editor's inputs are question settings, not answers. |
| 55 | R2 | Every action's field name is mapped to a page key (exact → case-insensitive → label ignoring case, "*", punctuation and spaces; ambiguous → rejected). CPGRAMS rules (state → district list, rule-parser ids) run only on the replica, which sends `page_context.form = "cpgrams-replica"` (older callers with only CPGRAMS ids count as the replica); the extension sends `"page"`. On real pages a select set after another select in the same turn is passed on even if not in the current list; the filler waits for the option. Prompt: copy keys exactly, name fields by label. | "district" on a page with keys State/District went through the CPGRAMS check and was rejected with "needs the state first" although State was filled. |
| 56 | R2 | Fill-failure replies stay template-only via `/api/readback` (not a second brain call): fast, no key needed, and cannot change actions. English now reads "I couldn't fill {label}: …". | Spec asked for one approach; a second LLM call could re-decide the fill. |
| 57 | R2 | Panel keeps one mic stream open while ready and visible (closed when hidden); "Listening" + glow + beep only after MediaRecorder's `start` event; Debug logs press → recording delay (~60 ms warm). Empty / < 400 ms audio, a 422, or no words from STT → "I didn't catch that, hold the button and speak" in the current language. Panel STT timeout 45 s (> backend 20 s + one retry). | First words were cut off ("నా. నా."), and empty audio was reported as "speech service failed". Chrome shows its mic-in-use dot while the panel is open. |

---

## What to validate

Checklist for developers, friends doing a clean clone, and pre-submission. The steps below are the Round 2 grading gate. Today's extension and vision behavior are in the root README.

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
| LLM `sarvam-105b` (thinking off) | Script tries `/v1` + `reasoning_effort: null`, `/v1` + `"none"`, `/v2` + `null` with the real brain prompt; pick the fastest line that says `valid … 7/7 fields right` |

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

- Live CPGRAMS renames fields or drops Select2 → check `extension/fillAny.js` (option aliases, Select2 detection)  
- Smoke test shows a different route / thinking-off value for `sarvam-105b` → set `SARVAM_LLM_PATH` / `SARVAM_LLM_REASONING_EFFORT` (no code change)  
- Judges’ Docker host has no Compose v2 → document `docker-compose` alias in README  
