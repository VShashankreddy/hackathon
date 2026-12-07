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
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from app import assist, pipeline, services
from app.config import get_settings
from app.forms import cpgrams
from app.parse import brain as brain_llm
from app.parse.llm_mapper import ExtractError
from app.sarvam.client import SarvamError, close_client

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
        # Every language STT can detect and the brain / TTS can answer in.
        "languages": [{"code": c, "name": n} for c, n in brain_llm.LANG_NAMES.items()],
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
MAX_IMAGE_BYTES = 4_000_000
_IMAGE_TYPES = {
    "image/jpeg": "image/jpeg",
    "image/jpg": "image/jpeg",
    "image/pjpeg": "image/jpeg",
    "image/png": "image/png",
    "image/webp": "image/webp",
}
_SUFFIX_TYPES = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
}


def _image_type(upload: UploadFile) -> str | None:
    raw = (upload.content_type or "").split(";")[0].strip().lower()
    if raw in _IMAGE_TYPES:
        return _IMAGE_TYPES[raw]
    if raw.startswith("image/"):
        return None
    name = (upload.filename or "").lower()
    for suffix, mime in _SUFFIX_TYPES.items():
        if name.endswith(suffix):
            return mime
    return None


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


# ---------------------------------------------------------------- step-by-step pipeline


def _no_key() -> JSONResponse:
    return JSONResponse(status_code=503, content={"error": "sarvam_key_not_set"})


def _sarvam_failed(e: SarvamError) -> JSONResponse:
    return JSONResponse(status_code=502, content={"error": str(e), "step": e.step})


@app.post("/api/stt")
async def api_stt(
    audio: UploadFile = File(...),
    language: str = Form("auto"),
    state: str | None = Form(None),
) -> Any:
    """Speech-to-text (Sarvam saaras:v4). → {transcript, language, timings_ms}."""
    if not settings.sarvam_key_set:
        return _no_key()
    data = await audio.read()
    if not data:
        raise HTTPException(status_code=422, detail="empty audio")
    if len(data) > MAX_AUDIO_BYTES:
        raise HTTPException(status_code=413, detail="audio too large (max ~25 s)")
    try:
        out = await services.stt(
            data,
            filename=audio.filename or "speech.webm",
            content_type=audio.content_type or "audio/webm",
            language=language,
            state=state,
        )
    except SarvamError as e:
        return _sarvam_failed(e)
    log.info("stt lang=%s chars=%d %s", out["language"], len(out["transcript"]), out["timings_ms"])
    return out


class BrainIn(BaseModel):
    transcript: str = Field(..., max_length=2000)
    language: str = "auto"
    page_context: dict[str, Any] = Field(default_factory=dict)
    form_state: dict[str, Any] = Field(default_factory=dict)
    history: list[dict[str, str]] = Field(default_factory=list, max_length=10)


@app.post("/api/brain")
async def api_brain(body: BrainIn) -> dict:
    """One LLM call → intent + actions + reply (rule parser without a key / on failure)."""
    out = await services.brain(
        transcript=body.transcript,
        language=body.language,
        page_context=body.page_context,
        form_state=body.form_state,
        history=body.history[-3:],
    )
    log.info(
        "brain engine=%s intent=%s actions=%d rejected=%d %s",
        out["engine"],
        out["intent"],
        len(out["actions"]),
        len(out["rejected"]),
        out["timings_ms"],
    )
    return out


class FillItem(BaseModel):
    field: str = Field(..., max_length=200)
    op: str = Field("set", max_length=10)
    value: str | None = Field(None, max_length=2000)
    code: str = Field("", max_length=40)


class ReadbackIn(BaseModel):
    language: str = "en-IN"
    intent: str = "fill"
    page_context: dict[str, Any] = Field(default_factory=dict)
    form_state: dict[str, Any] = Field(default_factory=dict)
    applied: list[FillItem] = Field(default_factory=list, max_length=200)
    failed: list[FillItem] = Field(default_factory=list, max_length=200)
    rejected: list[dict[str, Any]] = Field(default_factory=list, max_length=200)


@app.post("/api/readback")
async def api_readback(body: ReadbackIn) -> dict:
    """Reply after a fill where some fields failed on the page. Templates only; no key needed."""
    out = await services.readback_reply(
        language=body.language,
        intent=body.intent,
        page_context=body.page_context,
        form_state=body.form_state,
        applied=[a.model_dump() for a in body.applied],
        failed=[f.model_dump() for f in body.failed],
        rejected=body.rejected,
    )
    log.info(
        "readback lang=%s applied=%d failed=%d",
        out["language"],
        len(body.applied),
        len(body.failed),
    )
    return out


class TtsIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=2500)
    language: str = "en-IN"


@app.post("/api/tts")
async def api_tts(body: TtsIn) -> Any:
    """Text-to-speech (bulbul:v4-flash → bulbul:v3). → {audio_b64, model, timings_ms}."""
    if not settings.sarvam_key_set:
        return _no_key()
    try:
        out = await services.tts(body.text, body.language)
    except SarvamError as e:
        return _sarvam_failed(e)
    log.info("tts model=%s %s", out["model"], out["timings_ms"])
    return out


@app.post("/api/vision")
async def api_vision(
    image: UploadFile = File(...),
    url: str = Form("", max_length=2000),
    title: str = Form("", max_length=2000),
    dom: str | None = Form(None),
) -> Any:
    """Screenshot + DOM inventory → page_context any form's /api/brain can follow."""
    if not settings.sarvam_key_set:
        return _no_key()
    data = await image.read()
    if not data:
        raise HTTPException(status_code=422, detail="empty image")
    if len(data) > MAX_IMAGE_BYTES:
        raise HTTPException(status_code=413, detail="image too large (max 4000000 bytes)")
    mime = _image_type(image)
    if not mime:
        raise HTTPException(status_code=422, detail="image must be jpeg, png, or webp")
    dom_obj = _json_form(dom, {}, "dom")
    if not isinstance(dom_obj, dict):
        raise HTTPException(status_code=422, detail="dom must be a JSON object")
    if "fields" in dom_obj and not isinstance(dom_obj["fields"], list):
        raise HTTPException(status_code=422, detail="dom.fields must be a list")
    try:
        out = await services.screen_read(
            data, content_type=mime, url=url, title=title, dom=dom_obj
        )
    except services.KeyMissing:
        return _no_key()
    except SarvamError as e:
        return _sarvam_failed(e)
    except ExtractError as e:
        return JSONResponse(status_code=502, content={"error": str(e), "step": "vision"})
    log.info(
        "vision model=%s fields=%d %s",
        out["model"],
        len(out["page_context"]["fields"]),
        out["timings_ms"],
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
