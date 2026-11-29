"""TalkFill backend: FastAPI app."""

from __future__ import annotations

import asyncio
import json
import logging
import random
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app import assist, pipeline
from app.config import get_settings
from app.forms import cpgrams
from app.sarvam.client import close_client

settings = get_settings()
logging.basicConfig(
    level=settings.log_level.upper(),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
log = logging.getLogger("talkfill")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    mode = "Sarvam" if settings.sarvam_key_set else "Demo Mode (no SARVAM_API_KEY)"
    log.info("TalkFill backend starting — %s", mode)
    yield
    await close_client()


app = FastAPI(title="TalkFill API", version="0.1.0", lifespan=lifespan)

# Browser app (5173) + Chrome extension side panel (chrome-extension://…).
# Extension calls http://localhost:8000 directly for live .gov.in fills.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
    ],
    allow_origin_regex=r"chrome-extension://.*",
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> dict:
    return {
        "status": "ok",
        "sarvam_key_set": settings.sarvam_key_set,
        "models": settings.public_models(),
    }


@app.get("/api/forms/cpgrams/schema")
async def cpgrams_schema() -> dict:
    return cpgrams.schema()


class TextTurnIn(BaseModel):
    transcript: str = Field(..., max_length=2000)
    language: str = "te-IN"
    form_state: dict[str, Any] = Field(default_factory=dict)


@app.post("/api/voice/text-turn")
async def voice_text_turn(body: TextTurnIn) -> dict:
    out = pipeline.text_turn(body.transcript, body.language, body.form_state)
    log.info(
        "text-turn engine=%s intent=%s actions=%d rejected=%d",
        out["engine"],
        out["intent"],
        len(out["actions"]),
        len(out["rejected"]),
    )
    return out


MAX_AUDIO_BYTES = 5 * 1024 * 1024  # ~25 s of WebM/Opus is far smaller


def _json_form(raw: str | None, default: Any, name: str) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except json.JSONDecodeError as e:
        raise HTTPException(status_code=422, detail=f"{name} is not valid JSON: {e.msg}") from e


@app.post("/api/assist/turn")
async def assist_turn(
    audio: UploadFile | None = File(None),
    transcript: str | None = Form(None, max_length=2000),
    language: str = Form("auto"),
    page: str | None = Form(None),
    history: str | None = Form(None),
    speak: bool = Form(True),
) -> dict:
    """Sarvam turn: audio (or typed transcript) + page context + recent turns.

    Needs SARVAM_API_KEY; without it the app uses /api/voice/text-turn (Demo Mode).
    """
    if not settings.sarvam_key_set:
        raise HTTPException(
            status_code=503,
            detail="SARVAM_API_KEY not set — Demo Mode uses /api/voice/text-turn",
        )
    audio_bytes = await audio.read() if audio is not None else None
    if audio_bytes is not None and len(audio_bytes) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="audio too large (max ~25 s)")
    if not audio_bytes and not (transcript or "").strip():
        raise HTTPException(status_code=422, detail="send audio or transcript")
    hist = _json_form(history, [], "history")
    out = await assist.assist_turn(
        audio=audio_bytes or None,
        audio_filename=(audio.filename if audio else None) or "speech.webm",
        audio_content_type=(audio.content_type if audio else None) or "audio/webm",
        transcript=transcript,
        language=language,
        page=_json_form(page, {}, "page"),
        history=hist if isinstance(hist, list) else [],
        speak=speak,
    )
    log.info(
        "assist-turn engine=%s intent=%s actions=%d rejected=%d timings=%s%s",
        out["engine"],
        out["intent"],
        len(out["actions"]),
        len(out["rejected"]),
        out["timings_ms"],
        f" error={out['error']}" if out["error"] else "",
    )
    return out


@app.get("/api/forms/cpgrams/states")
async def cpgrams_states() -> dict:
    return {"states": cpgrams.states()}


@app.get("/api/forms/cpgrams/districts")
async def cpgrams_districts(
    state: str = Query(..., min_length=1),
    delay: bool = Query(True, description="Simulate the real portal's AJAX latency"),
) -> dict:
    found = cpgrams.districts(state)
    if found is None:
        raise HTTPException(status_code=404, detail=f"Unknown state: {state}")
    if delay:
        await asyncio.sleep(random.uniform(0.3, 0.7))
    return {"state": state, "districts": found}
