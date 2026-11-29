# TalkFill Chrome extension (live CPGRAMS)

Thin Manifest V3 **side panel** that talks to the same FastAPI backend as the Docker web app (`http://localhost:8000`).

## What it does

1. Open [CPGRAMS Registration](https://pgportal.gov.in/Registration)
2. Open the TalkFill side panel → **Inspect page** (DOM awareness)
3. Hold to speak / type a turn → backend `/api/voice/text-turn` → fills live fields (incl. Select2 State→District)
4. Speaks a short read-back in the browser
5. **Never** fills Captcha or clicks Submit

## Load unpacked

1. Start the backend (`docker compose up --build` or local uvicorn on `:8000`)
2. Chrome → `chrome://extensions` → Developer mode → **Load unpacked** → select this `extension/` folder
3. Open `https://pgportal.gov.in/Registration`
4. Click the TalkFill icon (side panel). First time: **Mic permission** button.

## Demo utterance (hi-IN)

`Mera naam Ramesh Kumar hai, gender male, address 12-4-88 Kazipet, state Telangana, district Warangal nahi Hanamkonda, pincode 506001, mobile 9848012345, email ramesh.kumar@example.com.`

Live portal spells the district **Hanumakonda**; the extension maps Hanamkonda → Hanumakonda.

## Guardrails

- Host permission limited to `pgportal.gov.in` + `localhost:8000`
- Captcha field is forbidden in the fill mapper
- No auto-submit
