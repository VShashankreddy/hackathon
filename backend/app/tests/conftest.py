"""Fixtures: `fake` swaps Sarvam for an in-process fake and sets a test key."""

from __future__ import annotations

import httpx
import pytest
from pydantic import SecretStr

from app.config import get_settings
from app.sarvam import client as sarvam_client
from app.tests.sarvam_fakes import FAKE_KEY, FakeSarvam


@pytest.fixture
def fake(monkeypatch: pytest.MonkeyPatch) -> FakeSarvam:
    f = FakeSarvam()
    monkeypatch.setattr(get_settings(), "sarvam_api_key", SecretStr(FAKE_KEY))
    monkeypatch.setattr(
        sarvam_client,
        "get_client",
        lambda: httpx.AsyncClient(
            base_url=sarvam_client.BASE_URL, transport=httpx.MockTransport(f.handler)
        ),
    )

    async def no_sleep(_s: float) -> None:
        return None

    monkeypatch.setattr(sarvam_client.asyncio, "sleep", no_sleep)
    return f
