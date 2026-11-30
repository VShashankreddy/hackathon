"""Shared helpers: a fake Sarvam HTTP API and a CPGRAMS page context."""

from __future__ import annotations

import base64
import json
from typing import Any

import httpx

from app.forms import cpgrams

FAKE_KEY = "test-key-should-never-leak"
WAV_B64 = base64.b64encode(b"RIFF....WAVEfake").decode()

FILL_JSON = {
    "intent": "fill",
    "actions": [
        {"field": "name", "op": "set", "value": "Ramesh Kumar"},
        {"field": "gender", "op": "set", "value": "Male"},
        {"field": "state", "op": "set", "value": "Telangana"},
        {"field": "district", "op": "set", "value": "hanumakonda"},
        {"field": "pincode", "op": "set", "value": 506001},
        {"field": "mobile", "op": "set", "value": "+91 98480 12345"},
    ],
    "reply": None,
}


def page(**values: str) -> dict[str, Any]:
    fields = []
    for f in cpgrams.FIELDS:
        fields.append(
            {
                "key": f["id"],
                "label": f["label"],
                "type": f["type"],
                "required": f["required"],
                "options": f.get("options") or (cpgrams.states() if f["id"] == "state" else []),
                "value": values.get(f["id"], "India" if f["id"] == "country" else ""),
            }
        )
    return {
        "url": "http://localhost:5173/",
        "title": "CPGRAMS Registration",
        "text": "Mobile number is used to send an OTP. Aadhaar 1234 5678 9012 is not needed.",
        "fields": fields,
    }


class FakeSarvam:
    """Routes requests by path; each route is a list of responses used in order."""

    def __init__(self) -> None:
        self.routes: dict[str, list[httpx.Response]] = {}
        self.calls: list[httpx.Request] = []

    def on(self, path: str, *responses: httpx.Response) -> FakeSarvam:
        self.routes[path] = list(responses)
        return self

    def handler(self, request: httpx.Request) -> httpx.Response:
        self.calls.append(request)
        queue = self.routes.get(request.url.path)
        if not queue:
            return httpx.Response(404, json={"error": f"no fake for {request.url.path}"})
        return queue.pop(0) if len(queue) > 1 else queue[0]

    def bodies(self, path: str) -> list[dict[str, Any]]:
        return [json.loads(r.content) for r in self.calls if r.url.path == path]


def chat_resp(content: Any) -> httpx.Response:
    text = content if isinstance(content, str) else json.dumps(content, ensure_ascii=False)
    return httpx.Response(
        200,
        json={
            "choices": [
                {"message": {"role": "assistant", "content": text}, "finish_reason": "stop"}
            ]
        },
    )


def tts_ok() -> httpx.Response:
    return httpx.Response(200, json={"request_id": "r", "audios": [WAV_B64]})
