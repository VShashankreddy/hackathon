# TalkFill Chrome extension (v2)

Side panel for any web form. Speak in any Indian language Sarvam detects (Telugu, Hindi, English,
Tamil, Kannada, Malayalam, Marathi, Bengali, Gujarati, Punjabi, Odia): TalkFill fills the form on
the open tab and answers questions from that page, replying in the same language. Same pipeline as
the replica site. Design: [`docs/extension-v2-design.md`](../docs/extension-v2-design.md).

## Load and test

1. Start the backend: `docker compose up --build` (or uvicorn on port 8000).
2. Chrome → `chrome://extensions` → **Developer mode** on → **Load unpacked** → select this
   `extension/` folder. After any change here, click ↻ on the TalkFill card **and refresh the form tab**.
3. Open any `http`/`https` form, click the TalkFill icon. The panel reads the page by itself
   (no button) and shows "*title* · *N* fields · *M* required empty".
4. First time only: the panel shows **Allow microphone** → a tab opens → click
   "Allow microphone" → allow the prompt → the tab closes and the panel shows **Hold to speak**.
5. Hold the button (or hold **Space** while the panel is focused), speak, release. Or press
   **Alt+Shift+T** anywhere in Chrome to start, and again to stop. Recording stops by itself at 25 s.
6. Or type in the box and press Enter. **Review** reads back everything filled so far.

Settings (collapsed card): backend URL (default `http://localhost:8000`) and the optional screenshot
vision. Debug (collapsed): re-read, copy the page context, sample sentences, per-turn log with timings.

Test forms: `cd extension && python3 -m http.server 8765`, then open
`http://127.0.0.1:8765/test/fixtures/form.html` — State→District loading, Pin Code vs PIN,
Footpath vs OTP, Aadhaar, password, captcha, two fields that refuse writes — or
`.../test/fixtures/google-form.html` (Google Forms structure: "Your answer" placeholders,
role=radio / checkbox / listbox choices).

Automated checks of the reader and filler on both fixtures (real Chromium, no server):

```
npm i --no-save --prefix /tmp/tf-pw playwright-core
npx --prefix /tmp/tf-pw playwright-core install chromium   # or CHROME=/path/to/chrome
NODE_PATH=/tmp/tf-pw/node_modules node extension/test/pages.test.js
```

## One turn

1. Hold mic → `MediaRecorder` → 16 kHz mono WAV (`lib/audio.js`, port of the replica's recorder).
   The panel keeps the mic open while it is visible, so recording starts at once (Chrome shows its
   mic-in-use dot meanwhile). The button says "Starting mic…" until the recorder runs, then glows
   and beeps — speak after the beep. Debug shows the press → recording delay. Silence or a tap
   shorter than 0.4 s gives "I didn't catch that", never "speech service failed".
2. `POST /api/stt` (`language=auto`) — Sarvam detects the language. At the same time the panel
   re-reads the page (`TF_READ`).
3. `POST /api/brain` with the transcript, detected language, page context, current values, last 3 turns.
4. Fill (`TF_APPLY`). Each write is read back; failures carry a code (`option_unavailable`,
   `field_not_found`, `forbidden`, `not_applied`).
5. If anything failed, `POST /api/readback` replaces the reply so it never claims a field that was
   not set. Failed fields get a red outline.
6. `POST /api/tts` (Bulbul) in the reply language → play. Browser voice if TTS is unavailable.
   Pressing the mic while it speaks interrupts.

Languages: **Auto** is the default. Replies outside Telugu/Hindi/English are translated by the backend
with names and numbers kept exactly. If detection keeps guessing wrong, pick a language in the list.
Very short Latin replies ("ok", "haan") keep the previous turn's language.

## Without a Sarvam key (Demo Mode)

Banner: "browser speech (Google) + rule parser". The mic uses Chrome speech recognition with a fixed
language (Auto needs the key). The rule parser understands CPGRAMS-style details; replies outside
te/hi/en stay English. Nothing dead-ends.

## Labels and widgets

Each field's label comes from aria-labelledby, aria-label, `<label>`, the question's heading
(Google Forms), the table row, the title, nearby text — and the placeholder only last. Text like
"Your answer", "Choose" or "-- Select --" is never used as a label. ARIA radios, checkboxes and
dropdowns (Google Forms) are read with their options and filled by clicking. On a form builder's
editor (Google Forms `/edit`) the panel says "This is the form editor. Open Preview to fill it."

## What it will not do

Never fills captcha, password, OTP, PIN, or Aadhaar (`lib/sensitive.js`, mirrored in
`backend/app/sensitive.py`; "Pin Code"/"Pincode" are allowed). Never clicks Submit, never calls
`form.submit()`. The optional screenshot blurs sensitive fields and captcha images first.

## Files

| File | Runs in | Job |
|---|---|---|
| `manifest.json` | Chrome | MV3; `sidePanel, storage, scripting, tabs`; `<all_urls>`; `toggle-recording` command |
| `background.js` | service worker | open panel; Select2 write in the page (MAIN) world; forward the shortcut |
| `sidepanel.html/.css/.js` | side panel | UI state, recording, backend calls, tab tracking, reconciliation |
| `lib/audio.js` | side panel | recorder + WAV (port of `frontend/src/audio/*.ts` — keep in sync) |
| `lib/speech.js` | side panel | Demo Mode browser speech + browser voice |
| `lib/languages.js` | side panel | fallback language list, STT-failed / fill-failed phrases (11 languages), samples |
| `lib/sensitive.js` | form tab | sensitive-field word list |
| `pageReader.js` | form tab | fields, labels, values, page text; element registry |
| `fillAny.js` | form tab | writes + verification + failure codes |
| `content.js` | form tab | `TF_READ` / `TF_APPLY` / `TF_BLUR_SENSITIVE`; watches the page and sends `TF_PAGE_CHANGED` |
| `permission.html/.js` | own tab | one-time mic grant |

No static `content_scripts`: the panel injects `lib/sensitive.js`, `pageReader.js`, `fillAny.js`,
`content.js` when a tab is first read.

## Known limits

- Space push-to-talk only works while the panel has focus; click into the page and Space goes to the page.
- The shortcut is a toggle (Chrome reports the key press only), and needs the panel open.
- Forms inside iframes are not read yet (planned v2.1). Open shadow DOM and searchable ARIA
  comboboxes arrive with the new reader (design Phases 3–4).
- Typed Marathi is guessed as Hindi (same script); spoken Marathi is detected from the audio.
- The non-English failure phrases in `lib/languages.js` need a native-speaker check.
