# TalkFill extension v2 — design

Status: **Phases 0–2 (minimum demo build) implemented 7 Dec 2026**; Phases 3–5 not started.
Written 7 Dec 2026 against `main` @ `f229aa6`. Implementation notes: the stable-key stamping
(`data-talkfill-key`) is still Phase 3 — Phase 2 uses the registry with the existing name/id/`tf_<index>`
keys, which stay stable within a turn because the page is re-read right before each brain call.
Revision 2 (7 Dec 2026): open questions decided (§12), fill-result reconciliation (§5a), registry
type fix, 25 s recording cap, keyboard push-to-talk, Select2 re-detection at fill time, parity test
criteria, demo/full build split with effort estimates.

Goal: the side panel behaves like the replica (`frontend/`, :5173) does on the CPGRAMS form — same
voice pipeline, same conversation, same safety — but on any http/https form, without the manual
"Read screen" step and without screenshots by default.

---

## 0. Decisions in one screen

| Topic | Decision |
|---|---|
| Speech-to-text | `MediaRecorder` → 16 kHz mono WAV → `POST /api/stt` (Sarvam `saaras:v4`), language **Auto** by default. |
| Languages | **Any language Sarvam detects** (11: te, hi, en, ta, kn, ml, mr, bn, gu, pa, od), end to end: detection, brain, every reply (including fill read-backs and failure replies), and TTS. No te/hi/en limit anywhere in the panel. Template replies outside te/hi/en are translated by the LLM, with a check that values stay unchanged (§5b). |
| `webkitSpeechRecognition` | **Keep only as the no-key fallback** (Demo Mode), exactly like the replica. Never used when the backend has a key. |
| Sharing `recorder.ts` / `wav.ts` | **Copy** into `extension/lib/audio.js` (plain JS, ~150 lines) with a "port of" header. No bundler. |
| Page understanding | **DOM only**: improved form extractor + page-text→markdown + computed roles/names. Read automatically. |
| Screenshot + gemma4 | Optional, **off by default**, sensitive fields blurred before capture. `/api/vision` unchanged. |
| Stable field keys | `name` → `id` → `tf_<label-slug>[_n]`, stamped on the element as `data-talkfill-key` and reused on every later read. |
| Element registry | `Map<key, Element[]>` with strong references, **rebuilt on every read** (§3a). |
| Fill failures | Never speak a reply that claims success. If any fill result failed, the panel asks the new template-only `POST /api/readback` for a corrected reply (§5a). |
| Recording | Hold to talk, **auto-stop at 25 s** with a message. Space bar push-to-talk in the panel; `chrome.commands` toggle shortcut (§4a). |
| Backend URL | Settings field, stored in `chrome.storage.local`, default `http://localhost:8000`. |
| Shadow DOM | **Open shadow roots in v2** (read + fill). Closed roots are impossible. |
| iframes | **Later (v2.1)** — `allFrames` changes keys and messaging. Live pgportal registration shows no iframe (§12, Q10). |
| Backend | Small changes: sensitive-word regex fix, `clean_page` keeps `help/error/section/placeholder`, prompt prints them, dependent-select option check relaxed, **one additive endpoint `POST /api/readback`** (no LLM, no key needed). Existing endpoints keep their request/response shapes. |

---

## 1. Replica behaviour inventory → keep / adapt / drop

Source files: `frontend/src/App.tsx`, `audio/recorder.ts`, `audio/wav.ts`, `languages.ts`,
`fill/fillEngine.ts`, `speech/demoSpeech.ts`, `components/*`.

| Replica behaviour (where) | v2 | Reason |
|---|---|---|
| Hold-to-speak recorder, `MediaRecorder`, mime pick, 250 ms chunks (`recorder.ts`) | **Keep** (port) | Core parity. Works in the side panel once mic permission is granted for the extension origin. |
| Convert to 16 kHz mono 16-bit WAV (`wav.ts`) | **Keep** (port) | Sarvam rejects webm/opus. |
| Input level meter on the mic button (`recorder.ts` `onLevel`, `MicButton.tsx`) | **Keep** | Cheap; tells the user the mic is live. |
| `MIN_AUDIO_MS = 400`, ignore too-short clips (`App.tsx:33`) | **Keep** | Avoids empty STT calls on accidental clicks. |
| ~25 s clip limit (backend `MAX_AUDIO_BYTES` "~25 s", `main.py:88`) | **Keep, enforce in the panel** | Auto-stop at 25 s and send what was recorded (§4a), so a long hold never ends in a 413. |
| Mic-denied message (`recorder.ts` `NotAllowedError`) | **Adapt** | Panel shows the "Allow microphone" step instead of a text error. |
| Steps `Listening… → Transcribing… → Understanding… → Speaking…` (`App.tsx:35`) | **Keep** | Same labels drive the panel state machine (§4). |
| `POST /api/stt` with `language` + `state` hint (`api.ts:125`, `App.tsx:153`) | **Keep / adapt** | `state` = current value of a field whose label/key looks like "state", if any (it feeds CPGRAMS keyterms; harmless elsewhere). |
| Auto language: brain + TTS use STT's detected language (`App.tsx:157`) | **Keep, for all 11 languages** | Rule #1. The replica's picker only offers te/hi/en as overrides; the panel offers all 11 (§5b). |
| "Auto" only when key set; on 503 switch to a fixed language (`App.tsx:73-90`) | **Keep** | Browser speech needs an explicit language; the Demo Mode picker lists all 11 codes. |
| `STT_FAILED` spoken apology per language (`App.tsx:37`, te/hi/en only) | **Adapt** | Static one-line apology for all 11 languages in `lib/languages.js`, spoken in the previous turn's language (we don't know the new one — STT failed). |
| `POST /api/brain` with `page_context`, `form_state`, `history` (last 3) | **Keep** | Same endpoint, richer `page_context` (§6). |
| Fill immediately, show reply text before audio (`App.tsx:190-205`) | **Keep** | Perceived speed. |
| Green flash on filled fields (`fillEngine.ts`) | **Keep** | Already in `fillAny.js`. |
| Fill order from `schema.fill_order` | **Adapt** | No schema on arbitrary pages → **DOM order** (parents like State precede District on real forms) plus the existing state/district tie-break. |
| `forbidden: ["captcha"]` in `applyActions` | **Keep / extend** | captcha + password + OTP + Aadhaar, shared word list (§7). |
| Radio clear via caller (`App.tsx:192`) | **Drop** | Extension writes the real DOM; `fillAny.js` unchecks directly. |
| `POST /api/tts` → play WAV; browser voice on failure; `busy=false` while playing so the next turn can interrupt (`App.tsx:209-240`) | **Keep** | Same; pressing the mic stops playback. |
| Demo Mode (no key): browser speech recognition + rules + browser TTS (`demoSpeech.ts`) | **Keep** | Hard rule: never dead-end without a key. |
| `KeyMissingDialog` | **Adapt** | One-line banner in the panel: "No Sarvam key — Demo Mode (browser speech, rule parser)". |
| Language picker with Auto (`LanguagePicker.tsx`, `languages.ts`) | **Adapt** | Auto default; overrides for all 11 languages, taken from `GET /api/health` (`languages`), so the list has one source. The override is only for when detection keeps guessing wrong. |
| `INTRO` / `AUTO_INTRO` CPGRAMS instructions (`languages.ts:11-21`) | **Adapt** | Generic intro: "Speak in any Indian language — I can fill this form or answer from this page." |
| `SAMPLES` buttons (`languages.ts:23`) | **Drop from the main UI; keep in Debug** | They are CPGRAMS-specific. A Debug "Samples" list helps demos on the replica and testing without a mic. |
| Review button + `reviewed` + captcha-gated Submit (`App.tsx:90-94`) | **Adapt** | We do not own the page's Submit. Panel gets a **Review** button that sends the `review` turn (brain already reads every value back). Once no required field is empty, the panel shows "All required fields filled — check them, type the captcha and press Submit yourself." No submit interception. |
| Reset form (`App.tsx:74`) | **Drop** (keep "Clear conversation") | Wiping a real site's form is risky; clearing history is enough. |
| `Instructions.tsx` CPGRAMS facts | **Drop** | Page text markdown replaces it. |
| `Captcha.tsx`, `CpgramsForm.tsx` | **Drop** | Replica-only components. |
| Debug panel: per-turn transcript, intent, engine, actions, rejected, missing, timings, models, notes (`DebugPanel.tsx`) | **Keep** (collapsible) | Needed to debug real sites. Adds `read` and `fill` timings. |
| Typed text box | **Keep** | Fallback when the mic is unavailable; starts at the brain like `runText`. |
| Relative `/api/...` URLs | **Adapt** | Extension needs an absolute base → configurable URL (§8). |

---

## 2. Architecture

```
┌──────────────────────── Side panel (sidepanel.html/js) ────────────────────────┐
│ UI state machine · mic permission check · recorder (lib/audio.js)               │
│ backend calls (/api/health, /api/stt, /api/brain, /api/tts, opt. /api/vision)   │
│ tab tracking (chrome.tabs.onActivated / onUpdated) · injection · conversation   │
└──────▲──────────────────────────────┬───────────────────────────────────────────┘
       │ TF_PAGE_CHANGED              │ TF_READ / TF_APPLY / TF_BLUR_SENSITIVE
       │ (runtime.sendMessage)        │ (tabs.sendMessage)
┌──────┴──────────────────────────────▼──────────── Form tab, isolated world ─────┐
│ lib/sensitive.js · reader.js (fields + markdown + roles) · fill.js · content.js │
│ MutationObserver (debounced) · key registry (data-talkfill-key)                 │
└──────┬──────────────────────────────────────────────────────────────────────────┘
       │ TF_SELECT2 (runtime.sendMessage)
┌──────▼──────── Service worker (background.js) ──┐   ┌── Form tab, MAIN world ──┐
│ open panel on icon click                         │──▶│ $(sel).val(v)            │
│ executeScript(world:"MAIN") for Select2          │   │   .trigger("change")     │
└──────────────────────────────────────────────────┘   └──────────────────────────┘
┌── Permission tab (permission.html/js) ──┐
│ getUserMedia once → grant is stored for │  panel notices via permissions.query
│ the extension origin                    │  onchange / focus re-check
└─────────────────────────────────────────┘
```

### Who does what

| Context | Responsibilities |
|---|---|
| **Side panel** | Everything the user sees; mic permission check; recording + WAV; all `fetch` to the backend (it is the only context with a stable page lifetime and extension-origin CORS); tracking which tab is "the form"; injecting scripts; history; optional screenshot. |
| **Service worker** | Open the panel on icon click. Run the Select2 write in the MAIN world. Forward the `toggle-recording` keyboard command to the panel (§4a). Nothing else (MV3 workers are killed when idle; keep them stateless). |
| **Content scripts (isolated world)** | Read the page (fields, text, roles), keep the key registry, watch mutations, apply fills, temporarily blur sensitive fields for the optional screenshot. Never calls the backend. |
| **MAIN world** | Only the injected Select2 function from `background.js`. The inline-`<script>` path in `fillAny.js` is removed (CSP blocks it on many `.gov.in` sites and the MAIN-world path always works). |
| **Permission tab** | One `getUserMedia` call to obtain the grant. |

### Message types

| Type | From → to | Payload → response |
|---|---|---|
| `TF_READ` | panel → tab | `{}` → `{ok, page_context, form_state, rev, ms}` |
| `TF_APPLY` | panel → tab | `{actions:[{field,op,value}], optionTimeoutMs}` → `{ok, results:[{field,ok,value,code,error}], form_state}` (`code` on failures, §5a) |
| `TF_BLUR_SENSITIVE` | panel → tab | `{on: true\|false}` → `{ok}` (only for the optional screenshot) |
| `TF_PAGE_CHANGED` | tab → panel | `{url, rev}` — debounced; the panel re-reads if the tab is the one it tracks |
| `TF_SELECT2` | tab → service worker | `{selector, value}` → `{ok}` (unchanged) |
| `TF_TOGGLE_RECORDING` | service worker → panel | `{}` — sent when the `toggle-recording` command fires |

Removed: `TALKFILL_PING`, `TALKFILL_INSPECT`, `TALKFILL_READ_PAGE` (renamed `TF_READ`),
`TALKFILL_APPLY` (renamed `TF_APPLY`). The `TF_` prefix makes stale v1 scripts in an old tab ignore v2
messages, which forces a clean re-injection.

### Injection and tab tracking (replaces the Read screen gate and the 8 s poll)

- Panel open, `chrome.tabs.onActivated`, `chrome.windows.onFocusChanged`, and
  `chrome.tabs.onUpdated` with `status === "complete"` or a `url` change → `track(tab)`.
- `track(tab)`: if the URL is not http(s) → state `RESTRICTED`. Otherwise `ensureInjected(tab.id)`
  (send `TF_READ`; on "no receiver" run `executeScript({files:[...]})` and retry once), then store the
  result as the current page.
- The content script sets up a `MutationObserver` on `document` (childList, subtree, attributes
  `hidden|style|class|disabled|aria-hidden|aria-expanded`), debounced 600 ms. It recomputes only a
  cheap **signature** (keys + labels + option counts + visibility). If the signature changed it bumps
  `rev` and sends `TF_PAGE_CHANGED`. Value changes alone do not notify — values are re-read on every
  turn anyway.
- Single-page-app route changes arrive either as `onUpdated` URL changes or as mutations; both paths
  end in a re-read.
- The panel keeps a small **"↻ Re-read"** icon for debugging only; it is never required.

Privacy note: automatic reading happens **inside the browser**. Nothing leaves the machine until the
user speaks or types a turn.

---

## 3. Page extractor (DOM, no screenshot)

All of it runs in the tab (`reader.js`). Output is the `page_context` in §6.

### 3a. Form fields

Candidates: `input, textarea, select, [contenteditable=true]` and ARIA widgets
`[role=textbox|combobox|listbox|radiogroup|radio|checkbox|switch|spinbutton]`, collected with a walker
that **descends into open shadow roots** (`el.shadowRoot`).

Skip: types `hidden|submit|button|image|file|reset|color|range`, `disabled`, widget chrome
(`.select2-container` etc.), elements not rendered (`display:none`, `visibility:hidden`, `[hidden]`,
`aria-hidden=true` ancestor — but the Select2 native `<select>` and visually-hidden styled
radios/checkboxes stay, as today). **Below-the-fold fields are included.**

Per field:

| Property | How |
|---|---|
| `label` | Simplified accessible-name order: `aria-labelledby` → `aria-label` → `label[for]` → wrapping `<label>` → **table row** (`th`/first `td` of the same `tr`, or the column `th`) → `title` → `placeholder` → nearby preceding text (current `nearbyText`). Required star stripped from the label but kept as `required`. |
| `type` | `text, textarea, select, radio, checkbox, email, number, date, tel` (`tel`/`date` new; backend treats unknown types as text). ARIA `combobox/listbox` with options → `select`; `radiogroup` → `radio`; `switch` → `checkbox`. |
| `widget` | Panel/tab-only hint, **not sent to the brain**: `native`, `select2`, `aria-combobox`, `aria-radio`, `contenteditable`. Chooses the fill strategy. |
| `required` | `required`, `aria-required`, `*` in label, `.required` class on the label/group. |
| `options` | `<select>` non-placeholder option texts; radio labels; ARIA `role=option` texts under `aria-controls`/`aria-owns` (only if already rendered — many comboboxes render options lazily; then `options: []` and `notes: "options load on open"`). Cap 200. |
| `value` | Selected option text, checked radio label, `"yes"`/`""` for checkbox, `.value`, or `textContent` for contenteditable. |
| `placeholder` | Attribute, cap 120. |
| `help` | `aria-describedby` text, else sibling `.help-block, .form-text, small, .hint` in the same group. Cap 200. |
| `error` | `aria-invalid=true` + `aria-errormessage`/`describedby`, else visible `.error, .invalid-feedback, .text-danger, [role=alert]` in the same group. Cap 200. |
| `section` | Nearest `fieldset > legend`, else the nearest preceding `h1–h4` inside the form. Cap 80. |
| `format` | From `pattern`, `maxlength`, `inputmode`, `type=date` (e.g. `"6 digits"`, `"DD/MM/YYYY"`). Optional. |

#### Stable keys (fixes `tf_<index>`)

1. If the element already has `data-talkfill-key`, reuse it.
2. Else `name` (radio groups by `name`) if unique on the page.
3. Else `id` if unique.
4. Else `tf_` + slug(label) (lowercase ASCII, `_`, max 32), with `_2`, `_3` for collisions; if no
   label, `tf_` + slug(section) + `_` + type.
5. Stamp `data-talkfill-key` on the element (and on every radio of a group).

#### Element registry

The tab keeps **`registry: Map<key, Element[]>`** (strong references), **replaced wholesale on every
read**. `TF_APPLY` looks elements up there instead of re-reading the page.

Why not `WeakRef<Element[]>`: the `WeakRef` would point at the *array*, and nothing else holds that
array, so the garbage collector may clear it at any time — even while the elements are still on the
page — and `deref()` would return `undefined` mid-fill. Why not an array of per-element `WeakRef`s:
it works, but every lookup needs `deref()` + null checks for no benefit. The strong `Map` cannot
leak much: it is rebuilt on every read (a turn, a tab switch, or a debounced mutation), so it only ever
holds the elements of the latest read (tens of elements), and the whole content script is discarded
when the tab navigates.

Stale entries are handled at fill time: if `el.isConnected` is false (a framework re-rendered the
field), look the key up again with a deep query for `[data-talkfill-key="…"]` (including open shadow
roots), then by the name/id/label rule above. If a framework re-render drops the attribute, steps 2–4
regenerate the same key from the same name/id/label, so keys do not shift when unrelated fields appear
or disappear.

### 3b. Page text → compact markdown

Root: `main, [role=main], form`'s closest `main`/`article`, else `body`. Skip `nav, header, footer,
aside, [role=navigation|banner|contentinfo|search], script, style, noscript, svg, canvas, iframe,
button, select, option, input, textarea`, anything not rendered, anything whose class/id/alt mentions
captcha, cookie banners (`[id*=cookie], [class*=cookie]`).

Mapping: `h1–h6` → `#`…`######`; `li` → `- ` (ordered → `1. `); `p, div` text blocks → paragraphs;
`table` → one line per row, cells joined with ` | ` (max 20 rows per table); `strong/b` → `**…**`;
`a` → text only (no URLs). Collapse whitespace, drop duplicate lines, drop lines < 3 chars.

Size cap **6000 characters** (backend allows 8000; leave room for masking markers). Budget:
1. all headings (they are short and give structure),
2. blocks inside or adjacent to the `<form>` (instructions, notes, fees),
3. remaining blocks in document order,
until the cap; then append `…(truncated)` and set `text_truncated: true`. The extension also runs the
same Aadhaar/mobile masking as `mask_text` before sending (defence in depth; backend stays
authoritative).

### 3c. Roles and names without `chrome.debugger`

Compute `role` from the tag/type (`input[type=radio]` → radio, `select` → combobox/listbox, etc.) or an
explicit `role` attribute, and the name with the order in 3a. This catches custom widgets
(`div[role=combobox]`, `li[role=radio]`) that the current reader misses, without the debugger
permission and its "TalkFill is debugging this browser" banner.

### 3d. Approach comparison

| | **DOM extractor (v2)** | Screenshot + gemma4 (v1) | `chrome.debugger` a11y tree | Server-side fetch of URL |
|---|---|---|---|---|
| Speed | ~10–50 ms, local | 3–30 s (60 s with retry), per read | ~100–300 ms, local | 0.5–3 s |
| Accuracy for fields | High for native + Select2 + ARIA; misses canvas | Sees visuals, but keys must come from DOM anyway; may hallucinate labels | Highest (browser-computed names/roles) | Poor: no JS-rendered fields, no session, no values |
| Current values | Yes, live | Only if visible | Yes | No |
| Privacy | Nothing leaves until a turn; text masked | **Whole viewport incl. captcha image, typed numbers** sent to Sarvam | Local | Server hits gov site with no cookies; leaks URL |
| Permissions | host access (already) | `<all_urls>` / activeTab + capture | `debugger` (scary warning, yellow banner on every tab) | none in browser |
| iframes | Needs `allFrames` (v2.1) | Sees them visually but can't fill | Can attach to frames | No |
| Shadow DOM | Open roots: yes | Visually yes | Yes | No |
| Canvas forms | No | Partly (reads, can't fill) | No | No |
| Needs Sarvam key | No | Yes | No | No |

Conclusion: DOM extractor by default; vision as an opt-in "Look at the screen" for pages where the DOM
read finds **zero fields** or the user asks a visual question. Debugger and server fetch are rejected.

### 3e. Optional screenshot fallback (off by default)

Setting "Also send a screenshot (vision)" (default off). When on, and on every read where it applies:
1. `TF_BLUR_SENSITIVE {on:true}`: the tab adds a style tag that applies
   `filter: blur(12px) !important` to every field the sensitive-word test or `type=password` /
   `autocomplete=one-time-code` matches, plus `img, canvas` whose class/id/alt/src mentions captcha.
2. Wait two animation frames, `chrome.tabs.captureVisibleTab` (jpeg, q 65).
3. `TF_BLUR_SENSITIVE {on:false}` in a `finally`.
4. `POST /api/vision` as today. On **any** error (not just 503) keep the DOM read.

---

## 4. Panel UI states

Top line always shows one **status reason**; every disabled control has the same reason in a visible
caption under it and in `title`.

| State | Shown | Mic button | Text box / Send | Review |
|---|---|---|---|---|
| `BOOT` | "Checking backend and microphone…" | disabled — "Starting…" | disabled | disabled |
| `BACKEND_DOWN` | "Backend not reachable at {url}. Start it or change it in Settings." | disabled — same | disabled — same | disabled |
| `MIC_NEEDED` | **Only** the card "Allow microphone" + button (opens `permission.html`). Text box still usable below. | hidden | enabled (if page ok) | enabled |
| `MIC_DENIED` | "Microphone blocked for TalkFill. Open chrome://settings/content/microphone, allow TalkFill, then come back." | disabled — "Mic blocked" | enabled | enabled |
| `RESTRICTED` | "Open an http or https page with a form." | disabled — "No form on this tab" | disabled — same | disabled |
| `READING` | "Reading this page…" (usually < 100 ms, shown only if > 300 ms) | disabled — "Reading page" | disabled | disabled |
| `READY` | "{title} · {n} fields · {m} required empty" (or "No form fields — you can still ask about this page") | **enabled** | enabled | enabled if n > 0 |
| `RECORDING` | level meter, "Listening… release to send", countdown shown in the last 5 s ("5… 4…") | pressed | disabled — "Recording" | disabled |
| `TRANSCRIBING` / `UNDERSTANDING` / `FILLING` | step label | disabled — "Busy: {step}" | disabled — same | disabled |
| `SPEAKING` | reply text, "Speaking… (press the mic to interrupt)" | enabled (interrupts) | enabled | enabled |
| `DEMO` (modifier) | banner "No Sarvam key — Demo Mode: browser speech + rule parser." Language Auto disabled ("Auto needs the Sarvam key"). | uses browser speech | — | — |

Transitions:

```
BOOT ─health ok─▶ (mic check) ─granted─▶ (tab check) ─http(s)─▶ READING ─▶ READY
  │                    └─prompt─▶ MIC_NEEDED ─permission onchange/focus─▶ (tab check)
  │                    └─denied─▶ MIC_DENIED
  └─health fail─▶ BACKEND_DOWN ─(retry every 5 s, and on focus)─▶ BOOT
READY ─press─▶ RECORDING ─release─▶ TRANSCRIBING ─▶ UNDERSTANDING ─▶ FILLING ─▶ SPEAKING ─end─▶ READY
READY/any ─tab switch / navigation / TF_PAGE_CHANGED─▶ READING (if not busy; else queued)
any ─tab becomes chrome://─▶ RESTRICTED
```

Mic permission detection: on boot `navigator.permissions.query({name:"microphone"})`; subscribe to
its `onchange`; also re-query on `window focus` and `visibilitychange` (belt and braces — needs a live
check that `onchange` fires in the side panel after granting in another extension tab).

Health is re-checked every 5 s **only** while in `BACKEND_DOWN`, otherwise on focus and after a failed
call. The 8 s global poll is removed.

### 4a. Recording limits and keyboard push-to-talk

**25 s cap.** `RECORDING` starts a 25 000 ms timer. At 25 s the panel stops the recorder exactly as a
release would, shows "Stopped at 25 seconds — sending what I heard. Hold again to add more." and
continues the turn normally. The last 5 s show a countdown on the button. In Demo Mode (browser speech)
the same timer calls `recognition.stop()`. Rationale: replica/backend parity (`MAX_AUDIO_BYTES` is sized
for ~25 s), and Sarvam's synchronous STT is meant for short clips.

**Space bar (hold to talk) — panel focused.**
- `keydown` with `code === "Space"`, `!event.repeat`, and focus not in the text box, language picker,
  settings inputs or any other text-entry control → `preventDefault()` and start recording.
- `keyup` Space → stop. `blur` / `visibilitychange` while recording → stop (otherwise a lost `keyup`
  would leave the mic on until the 25 s cap).
- When focus is on the mic button itself, Space would also "click" it; the handler calls
  `preventDefault()` so only push-to-talk runs.
- **Limit:** works only while the side panel document has keyboard focus. As soon as the user clicks
  into the web page, key presses go to the page and the panel never sees them. The panel shows a hint
  "Space = hold to talk (when this panel is focused)".

**`chrome.commands` shortcut — works from anywhere in Chrome.**
- `manifest.json` adds `"commands": {"toggle-recording": {"suggested_key": {"default": "Alt+Shift+T",
  "mac": "Alt+Shift+T"}, "description": "Start / stop TalkFill recording"}}` and keeps
  `_execute_action` (defaults to opening the panel; the user can bind it at
  `chrome://extensions/shortcuts`).
- `background.js` `chrome.commands.onCommand("toggle-recording")` → `chrome.runtime.sendMessage
  ({type:"TF_TOGGLE_RECORDING"})` → the panel starts recording, or stops if already recording.
- **Limits:**
  1. Commands fire **only on key press, never on release**, so this is a **toggle** (press to start,
     press again to stop), not hold-to-talk. The 25 s cap still applies.
  2. It needs the panel to be open. If no panel answers the message, the service worker calls
     `chrome.sidePanel.open({windowId})` (allowed because a command is a user gesture) and the user
     presses again once it has loaded. Verify live in Phase 1.
  3. Suggested keys can clash with a site or OS shortcut; Chrome then leaves it unassigned and the user
     sets it at `chrome://extensions/shortcuts`. The panel shows the current binding via
     `chrome.commands.getAll()`.
  4. Starting `getUserMedia` in the panel while the page has focus must be checked live (expected to
     work once permission is granted, because the panel is an extension page with a stored grant).

---

## 5. One full turn (v2)

Precondition: `READY`, mic granted, key set, language "Auto".

1. **Press mic** (panel). `audio.startRecording(onLevel)` → `getUserMedia({audio:{channelCount:1,
   echoCancellation, noiseSuppression}})` → `MediaRecorder` (webm/opus), 250 ms chunks. Any playing
   reply is stopped. State `RECORDING`.
2. **Release** (panel), or Space up, or the toggle command again, or the 25 s auto-stop. `stop()` →
   Blob → `toWav16k` (decode + `OfflineAudioContext` resample) → `speech.wav`. If < 400 ms → back to
   `READY` with "Hold the button while you speak."
3. **In parallel** (panel):
   - `POST {base}/api/stt` multipart: `audio=speech.wav (audio/wav)`, `language=auto`,
     `state=<value of a field whose key/label matches /state/i, if any>`
     → `{transcript, language, language_probability, model, timings_ms:{stt}}`.
   - `TF_READ` → tab → `{page_context, form_state, rev}` (fresh values; the read is cheap, so we
     always read rather than overlay). Reading during STT hides its latency.
4. If STT returns 503 `sarvam_key_not_set` → switch to `DEMO`, keep the language as the last detected or
   `hi-IN`, ask the user to hold again (replica behaviour). On 502 → speak `STT_FAILED[lang]`.
5. **Brain** (panel): `POST {base}/api/brain`
   ```json
   {
     "transcript": "జిల్లా వరంగల్ కాదు హన్మకొండ",
     "language": "te-IN",
     "page_context": { …§6… },
     "form_state": { "Name": "Ramesh Kumar", "State": "Telangana", "District": "Warangal" },
     "history": [ { "user": "…", "reply": "…" } ]
   }
   ```
   `language` = STT's detected language (or the override). → `{intent, actions, rejected,
   reply_text, reply_source, language, missing_required, engine, model, timings_ms, notes}`.
   Intents: `fill | correct | question | clarify | review | readback | help | ack`.
6. **Fill** (panel → tab): if `actions.length`, `TF_APPLY {actions}`. The tab sorts actions by DOM order
   (state/district tie-break kept), looks up elements in the registry, writes each (§7), and for a
   detected Select2 sends `TF_SELECT2` to the service worker, which runs the jQuery write in the MAIN
   world. Every write is **verified** by reading the element back (§7). Returns
   `{results, form_state}` read once at the end. Fields flash green (successful ones only).
6b. **Reconcile** (panel, §5a): if any result has `ok: false` (or `TF_APPLY` itself failed), the panel
   replaces `reply_text` with the reply from `POST {base}/api/readback`. If every result is ok, the
   brain's reply is used unchanged and no extra call is made.
7. **Show** the final reply text and the conversation entry immediately (before audio).
8. **Speak** (panel): `POST {base}/api/tts {text: final_reply, language: brain.language}` →
   `{audio_b64, model, timings_ms}` → `new Audio("data:audio/wav;base64,…").play()`. On any failure,
   `speechSynthesis` with the same language. State `SPEAKING`; the mic stays enabled to interrupt.
9. **Debug**: transcript, detected language + probability, intent, engine/model, actions, rejected,
   missing, results, timings `{stt, read, brain, fill, tts}`.
10. `history` keeps the last 3 `{user, reply}`.

Typed turn: skip steps 1–4; `language` = override, or `"auto"` (backend `resolve_language` detects
from the script / Hinglish words).

### 5a. Fill-result reconciliation

**Problem.** `/api/brain` builds the reply *before* the page is touched ("I filled District Guntur,
please check"). If the write then fails — option never loaded, field disappeared, Select2 refused,
custom combobox had no match — the user hears a false success. The dependent-select relaxation (§6)
makes this more likely, because District values are now accepted before their options exist.

**Options considered.**

| Option | Verdict |
|---|---|
| A. Append a client-side template: "I couldn't set {label}; please choose it yourself." | Rejected. The brain's reply already said "District Guntur" was filled, so the appended sentence contradicts it. Fixing that needs the read-back templates and labels, which live in `backend/app/readback.py` (te/hi/en) — duplicating them in JS would drift. |
| B. Send the failures back to `/api/brain` for a corrected reply | Rejected. It re-runs the LLM (+1–2 s, needs the key), can re-interpret the transcript and propose different actions, and mixes "what did the user mean" with "what happened on the page". |
| **C. New template-only endpoint `POST /api/readback`** | **Chosen.** Deterministic, ~5 ms, no LLM, works in Demo Mode, reuses `readback.turn_text` and the same labels, and is only called when something failed. It is additive: `/api/brain` is unchanged. |

**Request** (panel → backend, only when ≥ 1 result failed):

```json
{
  "language": "te-IN",
  "intent": "correct",
  "page_context": { …same object sent to /api/brain… },
  "form_state": { …values read back AFTER the fill… },
  "applied":  [ { "field": "State", "op": "set", "value": "Andhra Pradesh" } ],
  "failed":   [ { "field": "District", "value": "Guntur", "code": "option_unavailable" } ],
  "rejected": [ …the brain's `rejected` list, passed through… ]
}
```

`code` comes from the fill result: `option_unavailable`, `field_not_found`, `forbidden`,
`not_applied` (write verified but the value did not stick), `page_unreachable` (whole `TF_APPLY`
failed; every action becomes a failure with this code).

**Response:** `{reply_text, language, missing_required, reply_source: "template"}`.

**Backend behaviour.**
- `clean_page` the context (sensitive fields dropped; failures on sensitive keys are ignored).
- Reply = `turn_text(lang, intent, applied, rejected + failed_as_rejections, form_state, missing,
  labels)`: only `applied` is read back as filled; each failure becomes "{label} — I couldn't set it,
  please choose it yourself" through new `REASONS` codes; then the existing "missing / next field"
  logic runs on the **after-fill** form state, so a failed required field is still listed as missing.
- New `REASONS` entries per language (native-speaker check needed before the demo):
  - en: "I couldn't set it; please choose it yourself"
  - hi: "मैं इसे नहीं भर पाया, कृपया इसे खुद चुनिए"
  - te: "దీన్ని నేను నింపలేకపోయాను, దయచేసి మీరే ఎంచుకోండి"
- Languages without hand-written templates (e.g. STT detects `ta-IN`): the reply is built in English
  and then translated with the same check as every other template reply (§5b). The user hears the
  failure in Tamil, not English. Only if translation fails (no key, LLM error, or a value changed)
  does the English text go out.
- `question` / `clarify` turns have no actions, so they never reach this path.
- If `/api/readback` itself fails, the panel uses a **minimal local fallback** in the user's language
  ("Some fields could not be filled — please check the highlighted fields.") and outlines failed
  fields in red on the page — never the original success reply.

**Response language:** `/api/readback` returns `reply_text` already in `language` (§5b), so the panel
sends it straight to `/api/tts`.

**Verification at fill time** feeds this: after each write `fill.js` reads the element back
(selected option text / checked radio / `.value`) and compares it, normalised, to the intended value.
A mismatch is reported as `not_applied` even if no exception was thrown.

---

### 5b. Any language, end to end

**Goal:** whatever Indian language the user speaks, TalkFill detects it and replies in it, as the
replica intends. No step may quietly fall back to te/hi/en.

**What happens today (backend, shared by the replica and the extension):**

| Step | Today | Any-language? |
|---|---|---|
| Detection, `/api/stt` `language=auto` | Sarvam `saaras:v4` returns `language_code` for 11 languages (`services.py:270-273`) | ✅ |
| Typed turns, `language=auto` | `guess_language` from the script: 9 Indic scripts + Hinglish words (`services.py:210-242`) | ✅ mostly (see risks: Devanagari → `hi-IN`, so Marathi typed text is guessed as Hindi) |
| Brain LLM | Gets `REPLY_LANGUAGE` for all 11 (`brain.py:20-32`, `:160`) | ✅ |
| `question` / `clarify` replies | LLM text in the user's language | ✅ |
| `fill` / `correct` / `review` / `readback` / `ack` / `help` replies | Hand-written templates in te/hi/en only (`TEMPLATE_LANGS`, `services.py:32`). Other languages use the LLM's `reply` if it wrote one, else **the English template** (`services.py:493-499`). The prompt's examples return `"reply": null` for fills, so English is common. | ❌ |
| `ack` reply | `readback.ack_reply` falls back to English for other languages | ❌ |
| TTS (Bulbul) | All 11 (`sarvam/tts.py:15`) | ✅ |
| Browser voice fallback | Uses the code; whether a voice exists depends on the OS | ⚠️ |

**Design: translate template replies, keep the values exact.**

1. Every template reply is built exactly as today: `turn_text`, `ack_reply`, `phrase`, and the new
   `/api/readback`. For a language outside te/hi/en it is built in **English**, so the content (which
   fields, which values, what is missing) is always correct and comes from validated actions.
2. New `services.localize(text, lang, keep: list[str])`:
   - te/hi/en → return the template as is (hand-written, reviewed, no extra call).
   - Any other code in `LANG_CODES` → one `sarvam-105b` call (thinking off, already wired), prompt:
     "Translate this spoken reply into {LANG_NAME}. Copy these values exactly as written: {keep}. Reply
     with only the translation."
   - `keep` = the values being read back (names, numbers, emails, option texts), taken from the
     actions/form state, **not** from the reply text.
   - **Check:** every string in `keep` (digits compared after stripping spaces) must appear in the
     output. If one is missing or changed → use the English template and add a note
     `localize: value changed, English used`.
   - No key, timeout (4 s), or error → English template plus a note. The demo never dead-ends.
3. Used by: `/api/brain` for every template-sourced reply, and `/api/readback`. `reply_source`
   becomes `"template+llm"` when translated.
4. The LLM's own fill-time `reply` is still **not** used for fill/correct, as today: it is written
   before the page is touched and can disagree with the validated actions. Translating the template
   is what guarantees "what you hear = what was filled".
5. Cost: one extra LLM call (~1 s) only for turns in languages other than te/hi/en that produce a
   template reply. te/hi/en turns are unchanged.

Why translate at runtime and not hand-write templates for all 11 languages: ~25 phrases × 8 languages
need native-speaker review we can't do before the demo, while runtime translation covers every
language Sarvam detects now. Later, frequent phrases can be frozen into reviewed templates, language by
language, with no API change.

Alternative considered: Sarvam's dedicated translation API. It may be a better fit (faster, built for
this), but its current model names and limits need checking first (§12). `localize()` hides the choice,
so it can be swapped without touching callers.

**Panel side:**
- **Auto is the default** whenever the key is set. The detected language (and its probability) is shown
  under the mic after each turn: "Detected: Tamil (0.93)".
- The override list comes from `GET /api/health` → new additive `"languages": [{"code":"ta-IN",
  "name":"Tamil"}, …]` (from `LANG_NAMES`). `lib/languages.js` keeps a copy only as a fallback if the
  backend is old.
- Language stickiness: if `language_probability` < 0.6 (short "haan", "ok"), keep the previous turn's
  language for the reply, but still send the transcript.
- Demo Mode (no key): the browser needs a fixed language, so the picker lists all 11 codes for Chrome
  speech recognition. Replies use the rule parser + templates; outside te/hi/en they stay English,
  because translation needs the key. The Demo banner says so.
- Browser voice fallback: `utterance.lang = code`; if `speechSynthesis.getVoices()` has no voice for
  that language, speak anyway and log "no browser voice for {code}" in Debug.

## 6. `page_context` contract (extension → `/api/brain`)

```json
{
  "url": "https://pgportal.gov.in/Registration",
  "title": "Registration | CPGRAMS",
  "lang": "en",
  "source": "dom",
  "text": "# Registration\n- Fields marked * are mandatory\n…",
  "text_truncated": false,
  "fields": [
    {
      "key": "Name",
      "label": "Name",
      "type": "text",
      "required": true,
      "options": [],
      "value": "",
      "placeholder": "Enter full name",
      "help": "As per your ID proof",
      "error": "",
      "section": "Personal details",
      "format": ""
    },
    {
      "key": "State",
      "label": "State",
      "type": "select",
      "required": true,
      "options": ["Andhra Pradesh", "Telangana", "…"],
      "value": "Telangana",
      "placeholder": "", "help": "", "error": "", "section": "Address", "format": ""
    }
  ]
}
```

- `source`: `"dom"` or `"dom+vision"`.
- `widget`, `rev`, and element references stay in the extension; they are **not** sent.
- `form_state`: `{key: value}` for non-empty values, same keys as `fields`. Sensitive fields never
  appear in either.

### Backend changes needed

| File | Change |
|---|---|
| `backend/app/services.py` `_SENSITIVE` / `is_sensitive` | Word-boundary regex shared with the extension (§7). Remove bare `\bpin\b` false positive on "Pin Code". Apply the camelCase/underscore split to keys before matching (`mobileOtp` → `mobile Otp`). |
| `services.py` `clean_page` | Keep `placeholder`, `help`, `error`, `section` (each capped 200, passed through `mask_text`), and `format`. Ignore unknown keys as today. |
| `backend/app/parse/brain.py` `_field_lines` | Print `section`, `format`, `help`, `error`, and `notes` (notes from vision are currently dropped from the prompt). One extra prompt rule: "If a field has an error, the page rejected its value — tell the user and ask again." |
| `backend/app/parse/validate.py` `_canon_generic` | **Dependent selects:** when the same batch also changes a select that appears earlier in `fields` (e.g. State), do not reject a later select's value as `not_option` — its options will reload. Accept the value (transliterated, capped) and let the extension's option matcher wait for it. Otherwise "change state to Andhra Pradesh, district Guntur" is rejected because District still lists Telangana's districts. |
| `backend/app/main.py` + `services.py` | **New `POST /api/readback`** (§5a): `ReadbackIn {language, intent, page_context, form_state, applied, failed, rejected}` → `services.readback_reply(...)`. No key required, no Sarvam call. |
| `backend/app/readback.py` | New `REASONS` codes `option_unavailable`, `field_not_found`, `forbidden`, `not_applied`, `page_unreachable` in te/hi/en. |
| `backend/app/services.py` `localize()` + `brain()` | **Any-language replies (§5b):** template replies for languages outside te/hi/en are built in English, then translated by `sarvam-105b` with a values-unchanged check; English on any failure. Used by `/api/brain` and `/api/readback`. Also helps the replica, which has the same English fallback today. |
| `backend/app/main.py` `/api/health` | Additive `"languages": [{code, name}]` from `LANG_NAMES`. |
| `frontend/src/api.ts` | Add `"ack"` to the `Intent` type (from PR #3). |
| `/api/brain`, `/api/stt`, `/api/tts`, `/api/vision`, `/api/health` | **No breaking request/response change.** `/api/brain` gets internal prompt/validation/translation changes, and `reply_source` may now be `"template+llm"`. `/api/health` gains one extra key. |

---

## 7. Filling (fill.js) and safety

### Writes

| Widget | Strategy (unchanged unless noted) |
|---|---|
| text / textarea / email / number / tel / date | `focus` → native value setter → `input`, `change` → `blur`. Works for React (setter), Angular/Vue (`input`). |
| contenteditable | **New:** `focus`, select all, `document.execCommand("insertText")` fallback to `textContent` + `input`. |
| native `<select>` | `waitFor` option (≤ 4 s, 50 ms poll) → native setter → `input`, `change`. **No Select2 round-trip unless the select is Select2 at fill time.** |
| Select2 | **Detected again at fill time** on the live element with `isSelect2Native(sel)` (classes `select2-hidden-accessible` / `select2-offscreen`, `data-select2-id`, or a `.select2-container` sibling). The read-time `widget:"select2"` is only a hint. Reason: many sites initialise Select2 lazily (after the read) or destroy and re-create it when a dependent list reloads (District after State), so the read-time answer can be stale in both directions. If Select2 → `TF_SELECT2` (MAIN world); else native write. Inline-script path removed. The check is a few attribute reads, so it costs nothing. |
| radio | `matchRadio` (value → label → gender code) → `click()`. |
| checkbox / switch | `click()`, fall back to `checked` + events. ARIA switch: `click()` and check `aria-checked`. |
| ARIA combobox | **New, best effort:** `click()` to open → wait ≤ 2 s for `[role=option]` whose text matches (same matcher) → `click()` it → verify the displayed value. Report `"option not available"` otherwise. |
| ARIA radio | **New:** `click()` the `[role=radio]` whose name matches. |

Performance: `TF_APPLY` uses the registry from the last read — **no full re-read per action**. One read
at the end produces `form_state` (and refreshes the registry). Wait after a select only when a later
action targets a select (the dependent list), not after every select.

Verification: after each write, read the element back (selected option text, checked radio label,
checkbox state, `.value`) and compare normalised to the intended value; a mismatch → `ok:false,
code:"not_applied"`. Every failure carries a `code` (`option_unavailable`, `field_not_found`,
`forbidden`, `not_applied`) for §5a. Failed fields get a red outline instead of the green flash.

### Safety — one shared word list

New `extension/lib/sensitive.js`, mirrored in `services.py` (a backend test asserts both lists match
by reading the JS file):

```
split camelCase and _ - into spaces, lowercase, then:
captcha | security code | verification code | password | passcode
| \botp\b | one time password | one-time | \bm-?pin\b | \bupi pin\b | \batm pin\b | \bpin\b(?!\s*code)
| aadhaar | aadhar | \buid\b
```

- "Pin Code", "PINCODE", "pincode", "Postal code" → allowed; bare "PIN", "mPIN", "UPI PIN", "ATM PIN"
  → blocked (decided, Q3). Live pgportal labels the field "Pincode", so it is allowed.
- "footpath" → allowed (`\botp\b`); "mobileOtp", "txtOTP", "otp_code" → blocked after the split.
- Also blocked by type/attribute: `type=password`, `autocomplete` containing `password`,
  `one-time-code`; captcha images by class/id/alt/src.

Applied at four points (as today, plus one): reader skips the field; markdown skips captcha hosts;
backend `clean_page` + `validate_page_actions`; filler refuses at write time; screenshot fallback
blurs. Submit: no `click()` on buttons/`type=submit`, no `form.submit()`/`requestSubmit()`, no Enter key
events — a test greps the extension for those calls.

---

## 8. Configuration

- Settings card (collapsed): **Backend URL** (default `http://localhost:8000`), **Send screenshot to
  vision** (off), **Language** (persisted). Stored in `chrome.storage.local` → the `storage`
  permission stays, now actually used.
- On save: `GET {url}/api/health`; show OK / error. Footer shows the active URL.
- Host access: `<all_urls>` already covers any backend URL. The backend already allows
  `chrome-extension://*` in CORS.

---

## 9. File-by-file plan

### `extension/`

| File | Action | Notes |
|---|---|---|
| `manifest.json` | **Change** | v0.3.0. Remove `activeTab` (covered by `<all_urls>`), `web_accessible_resources` (the permission page opens as an extension tab). Keep `sidePanel, scripting, tabs, storage`. Keep `<all_urls>` (decided, Q1). Drop the explicit localhost entries (covered). Add `commands` (`toggle-recording`, `_execute_action`) — §4a. |
| `sidepanel.html` | **Change** | Permission card, mic button with level ring, reason captions, language picker with Auto, Review + Clear buttons, collapsible Settings and Debug (with Samples). Remove Read screen button (keep small ↻). |
| `sidepanel.css` | **Change** | New states, level ring, captions. |
| `sidepanel.js` | **Rewrite** | State machine (§4), tab tracking/injection (§2), turn pipeline (§5), settings. ~500 lines. |
| `lib/audio.js` | **New** | Port of `frontend/src/audio/recorder.ts` + `wav.ts`; header "port of …; keep in sync". |
| `lib/speech.js` | **New** | Port of the parts of `frontend/src/speech/demoSpeech.ts` used in Demo Mode (browser recognition + `speechSynthesis`). |
| `lib/languages.js` | **New** | Fallback copy of the 11 codes/names (the live list comes from `/api/health`), generic intro, `STT_FAILED` for all 11 languages, Debug samples (from `languages.ts`). |
| `lib/sensitive.js` | **New** | Shared word list + `isSensitive(name,id,label,type,autocomplete)`. Injected into the tab and loaded by the panel. |
| `reader.js` | **New** (replaces `pageReader.js`) | Fields + stable keys + registry + markdown + roles + shadow DOM + signature. |
| `fill.js` | **New** (replaces `fillAny.js`) | Registry lookup, DOM order, widget strategies, no inline script. |
| `content.js` | **Change** | `TF_READ`, `TF_APPLY`, `TF_BLUR_SENSITIVE`; MutationObserver → `TF_PAGE_CHANGED`; drop PING/INSPECT. |
| `background.js` | **Change** | Message type rename `TF_SELECT2`; `chrome.commands.onCommand` → `TF_TOGGLE_RECORDING` (open the panel if nothing answers). |
| `permission.html` / `.js` | **Small change** | Close the tab automatically after a grant (`window.close()` after 1 s) and say "Return to the TalkFill panel". |
| `pageReader.js`, `fillAny.js` | **Delete** | Replaced. |
| `mapping.js`, `fillLive.js` | **Delete** | Dead (not injected since PR #3). |
| `README.md` | **Change** | New flow, settings, testing. |
| `test/fixtures/*.html` | **New** | Static test pages (§11): labels in tables, Pin Code + PIN, footpath, OTP, Aadhaar, captcha img, dependent selects, Select2, ARIA combobox, open shadow root, SPA step change. |

### Backend / frontend / docs

| File | Action |
|---|---|
| `backend/app/services.py` | `_SENSITIVE` + key split; `clean_page` keeps new field props; `readback_reply()`; `localize()` used for every template reply. |
| `backend/app/main.py` | `ReadbackIn` model + `POST /api/readback` route (additive); `languages` in `/api/health`. |
| `frontend/src/languages.ts`, `LanguagePicker.tsx` | Optional, same idea for the replica: overrides from `/api/health` `languages` instead of te/hi/en only. Auto already exists. |
| `backend/app/readback.py` | New fill-failure `REASONS` codes (te/hi/en). |
| `backend/app/parse/brain.py` | `_field_lines` prints section/format/help/error/notes; one prompt rule. |
| `backend/app/parse/validate.py` | Dependent-select relaxation. |
| `backend/app/tests/test_sensitive.py`, `test_page_context.py`, `test_readback_endpoint.py`, `test_localize.py` | **New** (§11). |
| `frontend/src/api.ts` | `"ack"` intent. |
| `docs/DECISIONS.md`, `CLAUDE.md`, `README.md` | Record v2 decisions; update test count and extension description. |

---

## 10. Phases (each independently testable)

| Build | Phases | What you can demo |
|---|---|---|
| **Minimum demo build** | **0 → 1 → 2** | Replica-parity voice (Sarvam STT, Auto detection of any of the 11 languages with replies in that language, Bulbul), no Read screen click, honest replies when a fill fails, works on CPGRAMS-like forms with today's reader/filler. |
| **Full build** | **+ 3 → 4** | Any reasonable form: better labels/help/errors, stable keys, ARIA widgets, shadow DOM, dependent selects across states, faster fills. |
| Polish | + 5 | Reason captions everywhere, Review button, docs. Small parts of 5 can be pulled into the demo build. |

Effort is a rough estimate for one developer who knows the codebase, working with Claude Code,
including manual testing. "Day" = a focused working day.

**Phase 0 — Cleanup and safety fixes** · *minimum demo* · ~0.5 day
- Delete `mapping.js`, `fillLive.js`; drop PING/INSPECT; manifest trims.
- Backend `is_sensitive` regex + camelCase split; `lib/sensitive.js` used by the current
  `pageReader.js`/`fillAny.js`.
- Configurable backend URL + Settings card.
- `"ack"` in `api.ts`.
- *Test:* pytest (new sensitive tests); extension still works with Read screen on the replica; a "Pin
  Code" fixture field now appears; a wrong port in Settings shows Backend down.

**Phase 1 — Mic + Sarvam STT parity, any language** · *minimum demo* · ~2 days
- Permission check + "Allow microphone" step with auto-detect; `lib/audio.js`; `/api/stt` with Auto;
  detected language (any of 11) → brain/TTS, shown as "Detected: …"; stickiness rule; overrides from
  `/api/health` `languages`; Demo Mode browser speech labelled "browser speech (Google)"; 11-language
  `STT_FAILED`; level meter; typed fallback.
- Backend: `localize()` + `languages` in `/api/health` (+0.5 day), so fill read-backs are spoken in
  the detected language from the first demo build.
- 25 s auto-stop with message; Space push-to-talk; `toggle-recording` command.
- **First task: live spike** (½ day of the 1.5) — grant in the permission tab, record in the panel,
  `permissions.query` `onchange`, command → panel recording while the page has focus. Everything else
  in this phase depends on it.
- *Test:* parity check (§11 step 7) on the replica; a Tamil and a Kannada fill both read back in that
  language; without a key → Demo Mode; hold > 25 s → auto-stop message and the turn still runs; Space
  and the shortcut start/stop recording; pytest `test_localize.py`.

**Phase 2 — Automatic page reading + fill reconciliation** · *minimum demo* · ~1.5 days
- Remove the Read screen gate and the 8 s poll; tab events; injection on demand; MutationObserver +
  `TF_PAGE_CHANGED`; read in parallel with STT; vision behind the off-by-default setting with blur and
  DOM fallback on any error.
- Fill verification + failure codes in the current `fillAny.js`; Select2 re-detection at fill time;
  registry as `Map<key, Element[]>`.
- Backend `POST /api/readback` + new `REASONS`; panel reconciliation (§5a).
- *Test:* open panel on the replica → READY without clicking; switch tabs → follows;
  `chrome://extensions` → RESTRICTED with reason; SPA fixture step change → field count updates; force a
  failure (fixture select without the option) → reply says it couldn't set that field, never "filled";
  pytest for `/api/readback`.

**Phase 3 — Extractor v2 + backend context** · *full build* · ~2 days
- `reader.js`: stable keys + `data-talkfill-key`, accessible names incl. table rows,
  help/error/section/format, ARIA roles, open shadow DOM, markdown text with 6000 cap and masking.
- Backend `clean_page` / `_field_lines` / prompt rule.
- *Test:* fixtures produce the expected `page_context` (Debug → "Copy page context"); a question
  answered from the markdown text; pytest for `clean_page` / `_field_lines`.

**Phase 4 — Fill v2** · *full build* · ~2 days
- `fill.js`: registry lookup, no per-action re-read, DOM order, contenteditable, ARIA combobox/radio;
  backend dependent-select relaxation (**only after** Phase 2's reconciliation is in, so a relaxed
  value that fails is reported honestly).
- *Test:* replica full-form sample fills all fields; "change state to Andhra Pradesh, district Guntur"
  works across states; Select2 on live CPGRAMS; ARIA combobox fixture; Debug `fill` timing drops vs v1.

**Phase 5 — UX polish and docs** · ~1 day
- Reason captions for every disabled control, Review button + "all required filled — check, type the
  captcha and press Submit yourself" hint, Clear conversation, Debug samples,
  README/CLAUDE.md/DECISIONS.md.
- *Test:* walk every state in §4 by hand (backend down, mic denied, chrome:// tab, busy, speaking).

Totals: **minimum demo ≈ 4 days**, **full build ≈ 8 days**, **with polish ≈ 9 days**.

**Later (v2.1)** — iframes via `allFrames` (keys prefixed with `frameId`), closed-shadow limitations
documented, optional per-site permission model.

---

## 11. Test plan

### Manual — replica (`http://localhost:5173`)

1. With key: open the panel → READY with the replica's field count, no button click.
2. Hold mic, say the Telugu sample (`languages.ts` SAMPLES[0]) → all fields filled, read-back in
   Telugu, asks for the next empty required field (captcha excluded).
3. "District Warangal nahi, Hanamkonda" → corrected; Hindi reply.
4. "హా సరే" → `ack`, nothing re-filled, next field asked.
5. "ఈ ఫిర్యాదు చేయడానికి ఫీజు ఎంత?" → answered from page text.
6. Review button → full read-back; nothing submitted; captcha untouched.
7. **Parity check** — run steps 2–5 through the replica's own widget and through the panel, and
   compare only:
   - `intent` — equal;
   - `actions` — the same set of `(field, op, value)`; fields compared by **label** (the replica uses
     CPGRAMS ids, the panel uses page keys), values compared after trim + case-fold;
   - reply **language** — equal (`turn.language`).
   
   The exact reply text is **not** compared: labels differ (page label vs CPGRAMS label), the LLM
   wording varies run to run, and reconciliation may rewrite it. Record both in a small table per run.
8. Without key: Demo banner, "browser speech (Google)", rule parser fills the CPGRAMS sample, browser
   voice.
9. Backend stopped → BACKEND_DOWN with URL; restart → recovers within 5 s.
10. Hold the mic for 30 s → auto-stop at 25 s with the message; the turn completes.
11. Space push-to-talk with the panel focused; click into the page and press Space → nothing records
    (expected limit); `Alt+Shift+T` toggles recording from the page.
12. Reconciliation: on a fixture, ask for an option that never loads → reply says it couldn't set that
    field, field outlined red, still listed as missing.
13. Any language, with Auto: speak a fill in **Tamil**, **Kannada**, **Marathi** and **Bengali** (one
    name + one number each is enough). For each: "Detected: …" shows the right language, the fill
    read-back and the next-field question are spoken in that language (not English), and the name and
    digits in the reply match what was filled. Then switch language mid-conversation (Telugu → Hindi)
    and check the reply follows.
14. A question in Malayalam ("is there a fee?") → answered in Malayalam from the page text.

### Manual — public forms (verify they are still live before the demo; never submit)

| Page | What it exercises |
|---|---|
| `https://pgportal.gov.in/Registration` | Real CPGRAMS: State/District (Select2 per the 29 Nov inspection noted in `mapping.js`), image captcha (`alt="Captcha"`, `/Captcha/GetCaptcha`), gender radios, "Pincode". No iframe seen (§12 Q10). |
| `https://httpbin.org/forms/post` | Plain HTML form, radios, checkboxes, textarea, no framework. |
| WAI-ARIA APG combobox example (`https://www.w3.org/WAI/ARIA/apg/patterns/combobox/`) | ARIA combobox / listbox read + fill. |

Plus local fixtures in `extension/test/fixtures/` (serve with `python -m http.server`): table-row
labels, "Pin Code" vs "PIN", "Footpath" vs "Mobile OTP", Aadhaar, captcha image, dependent selects with
delayed AJAX, a select whose wanted option never loads, lazily-initialised Select2, open shadow-root
inputs, a two-step SPA form.

For each: field list in Debug is correct; sensitive fields absent; a 2-turn fill + one correction
works; failures are reported honestly; no submit happens; tab switching and navigation re-read
correctly.

### Backend tests to add

- `test_sensitive.py`: "Pin Code"/"pincode"/"PINCODE"/"Postal code" allowed; "PIN", "mPIN", "UPI PIN",
  "ATM PIN" blocked; "footpath" allowed; "mobileOtp", "txtOTP", "otp_code", "One Time Password"
  blocked; "Aadhaar No", "aadharNumber" blocked; the JS list in `extension/lib/sensitive.js` matches the
  Python list.
- `test_page_context.py`: `clean_page` keeps and caps `help/error/section/placeholder/format`, masks
  mobile/Aadhaar inside them, drops unknown keys and `widget`; `_field_lines` prints them and `notes`.
- `test_steps.py` additions: generic (non-CPGRAMS) page — `fill`, `correct`, `ack` asks for the next
  required empty field by **label**; dependent select accepted when State changes in the same batch,
  still rejected when it does not.
- `test_readback_endpoint.py`:
  - one applied + one failed → reply reads back only the applied field, and says the failed field
    (by page **label**, never a `tf_` key) couldn't be set — in te-IN, hi-IN and en-IN;
  - all failed (`page_unreachable`) → no "filled" phrase at all;
  - a failed **required** field is in `missing_required` and is the next field asked;
  - failures on sensitive keys are ignored (never spoken);
  - `ta-IN` → template built in English, then translated (fake LLM returns Tamil text containing
    the values) → Tamil reply; fake LLM drops a value → English reply + note;
  - works with **no Sarvam key** (no 503); for te/hi/en it makes no Sarvam call (`fake` fixture
    asserts zero calls);
  - rejected items from the brain are still spoken;
  - 422 on malformed `applied` / `failed`.
- `test_localize.py`:
  - te/hi/en → unchanged, zero LLM calls;
  - each of the other 8 codes in `LANG_CODES` → one LLM call whose prompt names that language;
  - a value missing from the translation (name, or digits after removing spaces) → English + note;
  - no key / LLM error / timeout → English + note, never an exception;
  - `/api/brain` fill turn with `language=ta-IN` and LLM `reply: null` → Tamil (translated) reply,
    `reply_source == "template+llm"` (today: English template);
  - `ack` in `kn-IN` → translated, not English;
  - `/api/health` lists all 11 languages.
- Keep the existing 148 tests green.

---

## 12. Decisions (resolved 7 Dec 2026) and remaining risks

| # | Question | Decision |
|---|---|---|
| Q1 | Permissions model | **Keep `<all_urls>`.** Per-site permissions maybe later. |
| Q2 | Browser speech in Demo Mode | **Keep**, labelled **"browser speech (Google)"** in the UI. |
| Q3 | Bare "PIN" | **Block bare "PIN"** (also mPIN / UPI PIN / ATM PIN). **Allow "Pin Code", "Pincode", "Postal".** |
| Q4 | Screenshot fallback | **Keep, off by default, sensitive fields blurred**, DOM fallback on any vision error. |
| Q5 | Shared audio code | **Copy** into `extension/lib/audio.js` (with a "port of" header). |
| Q6 | Hosted backend | **None for now.** Settings URL defaults to localhost; no auth token. |
| Q7 | `data-talkfill-key` on page elements | **OK.** |
| Q8 | Review gate | **OK as read-back + hint. Never block, click or otherwise touch the site's Submit.** |
| Q9 | ARIA combobox filling | **Best effort is OK**; failures go through reconciliation (§5a). |
| Q10 | iframes | **v2.1.** Live check, 7 Dec 2026: `https://pgportal.gov.in/Registration` returned 200 and the registration form (Name, Gender, Address, Country, State, District, Pincode, Mobile, Phone, E-mail, Security Code) is in the page body; **no `<iframe>`/`<frame>` was seen.** Caveat: this was read through a text-converting fetch tool, not a browser, so confirm in DevTools (`document.querySelectorAll("iframe").length` on that page) during Phase 0. The same fetch showed the captcha as an image (`alt="Captcha"`, `src=/Captcha/GetCaptcha`), the postal field labelled "Pincode", and no OTP/password field. |
| Q11 | Page text cap | **6000 characters.** |

Remaining risks:
- **Mic in the side panel:** `getUserMedia` + `MediaRecorder` after a grant from the permission tab,
  `permissions.query` `onchange` firing in the panel, and recording started by the keyboard command
  while the page has focus must be verified live at the start of Phase 1 (fallback: re-query on focus —
  already designed in).
- **Auto language flips** between turns on short utterances ("haan") — STT may label them `en-IN`.
  Mitigation: if `language_probability` < 0.6, keep the previous turn's language.
- **Translation quality outside te/hi/en.** Replies in ta/kn/ml/mr/bn/gu/pa/od are machine-translated
  at runtime. The values-unchanged check stops wrong data being read back, but wording may be stiff.
  Spot-check a few with native speakers before the demo.
- **Extra latency outside te/hi/en:** about +1 s per template reply (one LLM call). te/hi/en are
  unchanged.
- **Sarvam translation API (open):** check whether Sarvam's dedicated translation endpoint (current
  model names, limits, latency) beats `sarvam-105b` for this. `localize()` can switch with no API change.
- **Typed-text detection:** Devanagari text is guessed as Hindi, so typed Marathi (and Konkani, Nepali)
  is answered in Hindi unless the user picks the override. Spoken input is fine, because Sarvam STT
  detects the language from audio.
- **Demo Mode (no key)** can recognise all 11 languages through Chrome, but replies outside te/hi/en
  stay English, because translation needs the key.
- **New te/hi failure phrases** need a native-speaker check before the demo.
- **MutationObserver cost** on heavy pages — debounce + signature-only keeps it cheap; disconnect while
  filling to avoid self-triggered re-reads.
- **Stale scripts after an extension reload** — the `TF_` message rename and re-injection on "no
  receiver" handle it; a hard refresh may still be needed on some pages.
- **Field values go to the LLM** (names, mobile numbers) — needed to fill; page *text* is masked,
  field values are not. Same as the replica.
- **Keyboard shortcut clashes** — `Alt+Shift+T` may be taken; the user rebinds at
  `chrome://extensions/shortcuts`.
- **pgportal Select2 status** — the 29 Nov inspection (in `mapping.js`) saw Select2; the 7 Dec text
  fetch could not show class names. Fill-time re-detection (§7) handles either case.
