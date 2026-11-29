# Decisions log

Short record of choices made without asking, so they can be revisited.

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
