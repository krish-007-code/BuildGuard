from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class SettingsOut(BaseModel):
    id: str
    project_id: str | None
    match_threshold_mm: float
    minor_threshold_mm: float
    min_coverage_ratio: float
    max_noise_mm: float
    units: str
    updated_at: datetime

    model_config = {"from_attributes": True}


class SettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    match_threshold_mm: float | None = Field(default=None, gt=0.0, le=500.0)
    minor_threshold_mm: float | None = Field(default=None, gt=0.0, le=1000.0)
    min_coverage_ratio: float | None = Field(default=None, ge=0.0, le=1.0)
    max_noise_mm: float | None = Field(default=None, gt=0.0, le=500.0)
    units: str | None = Field(default=None, pattern="^(mm|cm|m)$")
