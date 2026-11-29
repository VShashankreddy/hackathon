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
