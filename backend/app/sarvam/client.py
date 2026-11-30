"""Shared httpx.AsyncClient, auth header, timeouts, one retry on 429/5xx."""

from __future__ import annotations

import asyncio
import logging
import os
from typing import Any

import httpx

from app.config import get_settings

# Overridable for local mocks / testing only.
BASE_URL = os.environ.get("SARVAM_BASE_URL", "https://api.sarvam.ai").rstrip("/")
log = logging.getLogger("talkfill.sarvam")

_client: httpx.AsyncClient | None = None


class SarvamError(Exception):
    """A Sarvam step failed. `message` is safe to show in the UI (no key)."""

    def __init__(self, step: str, message: str, status: int | None = None):
        self.step = step
        self.status = status
        hint = " — check your key" if status in (401, 403) else ""
        super().__init__(f"Sarvam {step} failed: {status or 'error'} {message}{hint}".strip())


def get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(base_url=BASE_URL)
    return _client


async def close_client() -> None:
    global _client
    if _client is not None and not _client.is_closed:
        await _client.aclose()
    _client = None


def _headers() -> dict[str, str]:
    key = get_settings().sarvam_key()
    if not key:
        raise SarvamError("auth", "SARVAM_API_KEY not set")
    return {"api-subscription-key": key}


def _short(r: httpx.Response) -> str:
    return r.text[:300].replace("\n", " ")


async def post(step: str, path: str, *, timeout: float, **kwargs: Any) -> dict[str, Any]:
    """POST with one retry on 429/5xx/network errors. Returns parsed JSON."""
    client = get_client()
    last: SarvamError | None = None
    for attempt in range(2):
        try:
            r = await client.post(path, headers=_headers(), timeout=timeout, **kwargs)
        except httpx.TimeoutException:
            last = SarvamError(step, f"timed out after {timeout:.0f}s")
        except httpx.HTTPError as e:
            last = SarvamError(step, f"network error ({type(e).__name__})")
        else:
            if r.status_code == 200:
                try:
                    return r.json()
                except ValueError:
                    raise SarvamError(step, "response was not JSON", 200) from None
            log.warning("sarvam %s HTTP %s: %s", step, r.status_code, _short(r))
            last = SarvamError(step, _short(r), r.status_code)
            if r.status_code != 429 and r.status_code < 500:
                raise last
        if attempt == 0:
            await asyncio.sleep(0.6)
    assert last is not None
    raise last
