# TalkFill Chrome extension

Side panel for any web form. It reads the screen you have open, asks the local backend to understand that view, then holds a conversation that answers from the screen or fills the form.

## Load unpacked

1. Start the backend (`docker compose up --build`, or uvicorn on port 8000). The panel calls `http://localhost:8000`.
2. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → select this `extension/` folder.
3. Open any `http` or `https` form. After you reload the extension, refresh that tab.
4. Click the TalkFill icon. The side panel opens.
5. Click **Read screen**.
6. Hold **Hold to speak**, or type. The first time Chrome blocks the mic, click **Mic permission**, allow it in the tab that opens, then return to the panel.

TalkFill reads `http` and `https` pages. On a `chrome://` page or an extension page it says so and waits for a normal tab.

Host permission is `<all_urls>` plus `http://localhost:8000/*` and `http://127.0.0.1:8000/*`. There is no static `content_scripts` entry. The panel injects `pageReader.js`, `fillAny.js`, and `content.js` when it reads or fills.

## Conversation

**Read screen** captures the visible tab and reads the DOM: labels, current values, options, and visible help or FAQ text, including fields below the fold. That result is the page context for every follow-up.

Speak or type. TalkFill refreshes the current field values, then answers from that screen or fills the form. It writes text inputs, textareas, radios, checkboxes, and selects. Select2 is written in the page world by the service worker (`background.js`), because a content script cannot see the page's jQuery and many `.gov.in` sites block inline scripts.

Follow-up turns keep using that screen read until you click **Read screen** again. On a long form, scroll, then **Read screen** again so the new viewport is in the screenshot.

The mic is Chrome speech recognition. Spoken replies use `/api/tts` when a Sarvam key is set on the backend. When TTS is unavailable, the browser speaks the reply.

## What it will not do

It never fills captcha, password, OTP, or Aadhaar. It never clicks Submit and never calls `form.submit()`.

## Vision and the Sarvam key

Vision needs `SARVAM_API_KEY` on the backend. The key is not packaged with the extension.

With no key, `/api/vision` returns 503 `sarvam_key_not_set` and TalkFill keeps the DOM field list only. Questions about the page, and fills on a form that is not the built-in CPGRAMS shape, need that key. The rule parser can still fill a CPGRAMS-style registration from the demo utterance.

With a key, Read screen calls `gemma4` (`SARVAM_VISION_MODEL`). Later turns call the brain and Bulbul TTS.

## What the panel calls

**Read screen:** JPEG of the visible tab, DOM inventory, `POST /api/vision` (multipart image, url, title, dom JSON). Image types the backend accepts are jpeg, png, and webp. On 503 `sarvam_key_not_set`, the DOM read is stored as the page context. Another vision error leaves the last successful read in use.

**Speak or type:** read the DOM again for current values only, `POST /api/brain` with the stored screen text and field labels, apply any fill actions on the page, then `POST /api/tts`. Vision runs again only from **Read screen**.

`mapping.js` and `fillLive.js` are the older CPGRAMS-only helpers. The panel does not inject them. Chrome needs `manifest.json`, `background.js`, `sidepanel.html`, `sidepanel.css`, `sidepanel.js`, `pageReader.js`, `fillAny.js`, `content.js`, `permission.html`, `permission.js`, and `icons/`.
