"""LLM mapping helpers. The Sarvam chat call itself is wired in M3; this module
already holds the robust JSON extraction + schema check it relies on."""

from __future__ import annotations

import json
import re
from typing import Any, Literal

from pydantic import BaseModel, Field, ValidationError

Intent = Literal["fill", "correct", "review", "readback", "clear", "help", "unknown"]


class MappedAction(BaseModel):
    field: str
    op: Literal["set", "clear"] = "set"
    value: str | None = None


class Mapping(BaseModel):
    intent: Intent = "fill"
    actions: list[MappedAction] = Field(default_factory=list)


class ExtractError(ValueError):
    pass


def extract_json(text: str) -> dict[str, Any]:
    """Pull the outermost JSON object out of messy model output.

    Handles ``` fences, prose before/after, and trailing commas.
    """
    if not text or not text.strip():
        raise ExtractError("empty model output")
    s = re.sub(r"```(?:json)?", "", text, flags=re.IGNORECASE)
    start = s.find("{")
    end = s.rfind("}")
    if start == -1 or end <= start:
        raise ExtractError("no JSON object found")
    blob = s[start : end + 1]
    try:
        obj = json.loads(blob)
    except json.JSONDecodeError:
        cleaned = re.sub(r",\s*([}\]])", r"\1", blob)  # trailing commas
        try:
            obj = json.loads(cleaned)
        except json.JSONDecodeError as e:
            raise ExtractError(f"invalid JSON: {e.msg}") from e
    if not isinstance(obj, dict):
        raise ExtractError("top-level JSON is not an object")
    return obj


def parse_mapping(text: str) -> Mapping:
    """extract_json + pydantic validation. Raises ExtractError with a message
    suitable for a retry prompt."""
    obj = extract_json(text)
    try:
        return Mapping.model_validate(obj)
    except ValidationError as e:
        raise ExtractError(f"schema error: {e.errors()[0]['msg']}") from e
