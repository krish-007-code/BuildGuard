from __future__ import annotations

import re
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

PersonaRole = Literal["structural_engineer", "interior_qa", "project_manager", "safety_auditor"]
SiteStage = Literal["foundation", "framing", "mep_fitout", "handover"]
RiskPriority = Literal["safety", "schedule", "cost", "balanced"]
StrictnessMode = Literal["strict", "standard", "lenient"]

_CONTROL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


class ContextConstraints(BaseModel):
    """Explicit engineering and inspection thresholds overriding defaults when supplied."""

    model_config = ConfigDict(extra="forbid")

    custom_match_mm: float | None = Field(default=None, ge=0.5, le=50.0)
    custom_minor_mm: float | None = Field(default=None, ge=1.0, le=100.0)
    min_coverage_pct: float = Field(default=25.0, ge=5.0, le=100.0)
    escalate_pending: bool = True


class InspectionUserContext(BaseModel):
    """Typed user and site context driving deterministic ranking and reasoning."""

    model_config = ConfigDict(extra="forbid")

    persona: PersonaRole = "structural_engineer"
    site_stage: SiteStage = "framing"
    priority_risk: RiskPriority = "balanced"
    strictness: StrictnessMode = "standard"
    site_location: str = Field(default="", max_length=120)
    weather_note: str = Field(default="clear", max_length=60)
    constraints: ContextConstraints = Field(default_factory=ContextConstraints)

    @field_validator("site_location", "weather_note", mode="before")
    @classmethod
    def _clean_text(cls, value: Any) -> str:
        if value is None:
            return ""
        cleaned = _CONTROL_CHARS_RE.sub("", str(value)).strip()
        return cleaned


class DiagnoseRequest(BaseModel):
    """Validated AI Inspector diagnosis & floor-by-floor verification payload."""

    model_config = ConfigDict(extra="forbid")

    project_id: str = Field(min_length=1, max_length=64)
    element_id: str | None = Field(default=None, max_length=64)
    question: str | None = Field(default=None, max_length=500)
    run_floor_audit: bool = True
    context: InspectionUserContext = Field(default_factory=InspectionUserContext)

    @field_validator("question", mode="before")
    @classmethod
    def _sanitize_question(cls, value: Any) -> str | None:
        if value is None:
            return None
        cleaned = _CONTROL_CHARS_RE.sub(" ", str(value)).strip()
        return cleaned or None


class DecisionFactor(BaseModel):
    """Single weighted factor explaining why a recommendation scored as it did."""

    factor: str
    weight: float
    impact: str


class RankedDecision(BaseModel):
    """Ranked actionable recommendation produced by the pure decision engine."""

    rank: int
    code: str
    title: str
    target: str
    verdict: Literal["Verified", "Flagged", "Pending"]
    score: float
    why: str
    next_action: str
    factors: list[DecisionFactor]


class LlmStructuredResponse(BaseModel):
    """Schema enforced on optional LLM output to prevent ungrounded claims."""

    model_config = ConfigDict(extra="forbid")

    summary: str = Field(min_length=1, max_length=1200)
    priority_focus: str = Field(min_length=1, max_length=300)
    next_steps: list[str] = Field(default_factory=list, max_length=5)
