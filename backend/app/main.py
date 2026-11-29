"""TalkFill backend: FastAPI app."""

from __future__ import annotations

import asyncio
import logging
import random
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from app import pipeline
from app.config import get_settings
from app.forms import cpgrams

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
