from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class ProjectBase(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    category: str = Field(default="Commercial High-Rise", max_length=120)
    type_tag: str = Field(default="Superstructure", max_length=64)
    location: str = Field(default="", max_length=200)
    client: str = Field(default="", max_length=200)
    footprint_shape: str = Field(default="rectangle", max_length=32)
    foundation_type: str = Field(default="raft", max_length=32)
    structural_system: str = Field(default="rcc", max_length=32)
    plot_width: float = Field(default=12.0, ge=4.0, le=200.0)
    plot_depth: float = Field(default=10.5, ge=4.0, le=200.0)
    show_crane: bool = True


class ProjectCreate(ProjectBase):
    model_config = ConfigDict(extra="forbid")

    initial_floors: int = Field(default=0, ge=0, le=60)


class ProjectUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str | None = Field(default=None, min_length=1, max_length=200)
    category: str | None = Field(default=None, max_length=120)
    type_tag: str | None = Field(default=None, max_length=64)
    location: str | None = Field(default=None, max_length=200)
    client: str | None = Field(default=None, max_length=200)
    footprint_shape: str | None = Field(default=None, max_length=32)
    foundation_type: str | None = Field(default=None, max_length=32)
    structural_system: str | None = Field(default=None, max_length=32)
    plot_width: float | None = Field(default=None, ge=4.0, le=200.0)
    plot_depth: float | None = Field(default=None, ge=4.0, le=200.0)
    show_crane: bool | None = None


class ProjectMemberCreate(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=3, max_length=255)
    role: Literal["editor", "viewer"] = "viewer"


class ProjectMemberOut(BaseModel):
    id: str
    project_id: str
    user_id: str
    user_email: str = ""
    user_full_name: str = ""
    role: str
    created_at: datetime

    model_config = {"from_attributes": True}


class LevelOut(BaseModel):
    id: str
    project_id: str
    floor_number: int
    name: str
    elevation_m: float
    height_m: float
    scale: float
    stage: str

    model_config = {"from_attributes": True}


class ElementOut(BaseModel):
    id: str
    project_id: str
    level_id: str | None
    ifc_global_id: str | None
    ifc_type: str
    category: str
    name: str
    planned_x: float
    planned_y: float
    planned_z: float
    dim_x: float
    dim_y: float
    dim_z: float
    properties_json: dict[str, Any]

    model_config = {"from_attributes": True}


class ProjectOut(ProjectBase):
    id: str
    is_demo: bool
    is_sample: bool = False
    reconstruction_confidence: float | None = None
    accuracy_note: str | None = None
    photo_path: str | None
    health_score: float
    progress_4d: float
    rms_error_mm: float | None
    telemetry_json: dict[str, Any]
    trend_4d_json: list[float]
    created_at: datetime
    updated_at: datetime
    level_count: int = 0
    element_count: int = 0
    scan_count: int = 0
    bim_model_count: int = 0

    model_config = {"from_attributes": True}


class ProjectTreeOut(BaseModel):
    project: ProjectOut
    levels: list[LevelOut]
    bim_models: list[dict[str, Any]]
    scans: list[dict[str, Any]]
    reports: list[dict[str, Any]]
