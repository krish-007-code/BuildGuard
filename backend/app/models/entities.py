from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.core.database import Base


def _uuid() -> str:
    return str(uuid.uuid4())


def _utcnow() -> datetime:
    return datetime.now(UTC)


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    full_name: Mapped[str] = mapped_column(String(120), nullable=False)
    role: Mapped[str] = mapped_column(String(24), nullable=False, default="engineer", index=True)
    hashed_password: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="0")
    failed_login_attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    token_valid_after: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    daily_ai_date: Mapped[str | None] = mapped_column(String(16), nullable=True)
    daily_ai_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    external_ai_consent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="0")
    otp_code_hash: Mapped[str | None] = mapped_column(String(128), nullable=True)
    otp_expires_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    otp_purpose: Mapped[str | None] = mapped_column(String(24), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    name: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(120), nullable=False, default="Commercial High-Rise")
    type_tag: Mapped[str] = mapped_column(String(64), nullable=False, default="Superstructure", index=True)
    location: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    client: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    footprint_shape: Mapped[str] = mapped_column(String(32), nullable=False, default="rectangle")
    foundation_type: Mapped[str] = mapped_column(String(32), nullable=False, default="raft")
    structural_system: Mapped[str] = mapped_column(String(32), nullable=False, default="rcc")
    plot_width: Mapped[float] = mapped_column(Float, nullable=False, default=12.0)
    plot_depth: Mapped[float] = mapped_column(Float, nullable=False, default=10.5)
    show_crane: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    is_demo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, index=True)
    is_sample: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="0", index=True)
    reconstruction_confidence: Mapped[float | None] = mapped_column(Float, nullable=True)
    accuracy_note: Mapped[str | None] = mapped_column(Text, nullable=True)
    photo_path: Mapped[str | None] = mapped_column(String(512), nullable=True)
    health_score: Mapped[float] = mapped_column(Float, nullable=False, default=100.0)
    progress_4d: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    rms_error_mm: Mapped[float | None] = mapped_column(Float, nullable=True)
    telemetry_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    trend_4d_json: Mapped[list[float]] = mapped_column(JSON, nullable=False, default=list)
    boq_rates_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)

    levels: Mapped[list[Level]] = relationship(
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )
    bim_models: Mapped[list[BimModel]] = relationship(
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )
    scans: Mapped[list[Scan]] = relationship(
        back_populates="project", cascade="all, delete-orphan", passive_deletes=True
    )


class BimModel(Base):
    __tablename__ = "bim_models"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    file_format: Mapped[str] = mapped_column(String(16), nullable=False, default="ifc")
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    schema_version: Mapped[str | None] = mapped_column(String(32), nullable=True)
    element_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    level_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    parse_status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending", index=True)
    parse_error: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    project: Mapped[Project] = relationship(back_populates="bim_models")


class Level(Base):
    __tablename__ = "levels"

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bim_model_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("bim_models.id", ondelete="CASCADE"), nullable=True, index=True
    )
    ifc_global_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    floor_number: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    elevation_m: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    height_m: Mapped[float] = mapped_column(Float, nullable=False, default=3.4)
    scale: Mapped[float] = mapped_column(Float, nullable=False, default=1.0)
    stage: Mapped[str] = mapped_column(String(32), nullable=False, default="planned")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    project: Mapped[Project] = relationship(back_populates="levels")


class Element(Base):
    __tablename__ = "elements"
    __table_args__ = (
        Index("ix_elements_project_category", "project_id", "category"),
        Index("ix_elements_project_level", "project_id", "level_id"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bim_model_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("bim_models.id", ondelete="CASCADE"), nullable=True, index=True
    )
    level_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("levels.id", ondelete="SET NULL"), nullable=True, index=True
    )
    ifc_global_id: Mapped[str | None] = mapped_column(String(64), nullable=True, index=True)
    ifc_type: Mapped[str] = mapped_column(String(64), nullable=False, default="IfcBuildingElementProxy")
    category: Mapped[str] = mapped_column(String(64), nullable=False, default="Columns")
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    planned_x: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    planned_y: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    planned_z: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    dim_x: Mapped[float] = mapped_column(Float, nullable=False, default=0.45)
    dim_y: Mapped[float] = mapped_column(Float, nullable=False, default=0.45)
    dim_z: Mapped[float] = mapped_column(Float, nullable=False, default=3.4)
    bbox_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    properties_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    mesh_ref: Mapped[str | None] = mapped_column(String(255), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Scan(Base):
    __tablename__ = "scans"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    file_format: Mapped[str] = mapped_column(String(16), nullable=False)
    file_size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    point_count: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    octree_dir: Mapped[str | None] = mapped_column(String(512), nullable=True)
    bounds_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    noise_sigma_mm: Mapped[float | None] = mapped_column(Float, nullable=True)
    upload_status: Mapped[str] = mapped_column(String(32), nullable=False, default="pending", index=True)
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)

    project: Mapped[Project] = relationship(back_populates="scans")


class AlignmentRun(Base):
    __tablename__ = "alignment_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    bim_model_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("bim_models.id", ondelete="SET NULL"), nullable=True, index=True
    )
    scan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("scans.id", ondelete="CASCADE"), nullable=False, index=True
    )
    method: Mapped[str] = mapped_column(String(48), nullable=False, default="auto_fpfh_ransac_icp")
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="queued", index=True)
    progress_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    fitness: Mapped[float | None] = mapped_column(Float, nullable=True)
    inlier_rmse_m: Mapped[float | None] = mapped_column(Float, nullable=True)
    transform_matrix_json: Mapped[list[list[float]]] = mapped_column(JSON, nullable=False, default=list)
    manual_points_json: Mapped[dict[str, Any] | None] = mapped_column(JSON, nullable=True)
    duration_ms: Mapped[int | None] = mapped_column(Integer, nullable=True)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Deviation(Base):
    __tablename__ = "deviations"
    __table_args__ = (
        Index("ix_deviations_run_status", "alignment_run_id", "status"),
        Index("ix_deviations_elem_scan_run", "element_id", "scan_id", "alignment_run_id"),
    )

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    element_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("elements.id", ondelete="CASCADE"), nullable=False, index=True
    )
    scan_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("scans.id", ondelete="CASCADE"), nullable=False, index=True
    )
    alignment_run_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("alignment_runs.id", ondelete="CASCADE"), nullable=False, index=True
    )
    signed_offset_mm: Mapped[float | None] = mapped_column(Float, nullable=True)
    abs_offset_mm: Mapped[float | None] = mapped_column(Float, nullable=True)
    scanned_x: Mapped[float | None] = mapped_column(Float, nullable=True)
    scanned_y: Mapped[float | None] = mapped_column(Float, nullable=True)
    scanned_z: Mapped[float | None] = mapped_column(Float, nullable=True)
    scan_noise_mm: Mapped[float | None] = mapped_column(Float, nullable=True)
    coverage_ratio: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    point_count_near: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="uncertain", index=True)
    computed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Review(Base):
    __tablename__ = "reviews"
    __table_args__ = (Index("ix_reviews_project_element", "project_id", "element_id"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    element_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("elements.id", ondelete="CASCADE"), nullable=False, index=True
    )
    deviation_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("deviations.id", ondelete="SET NULL"), nullable=True, index=True
    )
    reviewer_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="Pending", index=True)
    comment: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class Photo(Base):
    __tablename__ = "photos"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    element_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("elements.id", ondelete="SET NULL"), nullable=True, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    location_label: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    width_px: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    height_px: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    uploaded_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Defect(Base):
    __tablename__ = "defects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    photo_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("photos.id", ondelete="CASCADE"), nullable=False, index=True
    )
    element_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("elements.id", ondelete="SET NULL"), nullable=True, index=True
    )
    level_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("levels.id", ondelete="SET NULL"), nullable=True, index=True
    )
    assigned_to: Mapped[str | None] = mapped_column(String(120), nullable=True)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    defect_type: Mapped[str] = mapped_column(String(64), nullable=False, default="Structural Crack")
    severity: Mapped[str] = mapped_column(String(24), nullable=False, default="minor", index=True)
    bbox_x_pct: Mapped[float] = mapped_column(Float, nullable=False)
    bbox_y_pct: Mapped[float] = mapped_column(Float, nullable=False)
    bbox_w_pct: Mapped[float] = mapped_column(Float, nullable=False)
    bbox_h_pct: Mapped[float] = mapped_column(Float, nullable=False)
    metric_label: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    source: Mapped[str] = mapped_column(String(32), nullable=False, default="manual")
    resolution_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="open", server_default="open", index=True
    )
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.5, server_default="0.5")
    review_status: Mapped[str] = mapped_column(
        String(24), nullable=False, default="unreviewed", server_default="unreviewed", index=True
    )
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class Report(Base):
    __tablename__ = "reports"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    file_path: Mapped[str] = mapped_column(String(512), nullable=False)
    reviewer_name: Mapped[str] = mapped_column(String(120), nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    summary_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class BuildDesign(Base):
    __tablename__ = "build_designs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    footprint_shape: Mapped[str] = mapped_column(String(32), nullable=False, default="rectangle")
    foundation_type: Mapped[str] = mapped_column(String(32), nullable=False, default="raft")
    structural_system: Mapped[str] = mapped_column(String(32), nullable=False, default="rcc")
    plot_width: Mapped[float] = mapped_column(Float, nullable=False, default=12.0)
    plot_depth: Mapped[float] = mapped_column(Float, nullable=False, default=10.5)
    floors_json: Mapped[list[dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    rough_concrete_m3: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    rough_steel_tons: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    gross_floor_area_m2: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    promoted_bim_model_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("bim_models.id", ondelete="SET NULL"), nullable=True
    )
    created_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class Setting(Base):
    __tablename__ = "settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, unique=True, index=True
    )
    match_threshold_mm: Mapped[float] = mapped_column(Float, nullable=False, default=5.0)
    minor_threshold_mm: Mapped[float] = mapped_column(Float, nullable=False, default=25.0)
    min_coverage_ratio: Mapped[float] = mapped_column(Float, nullable=False, default=0.25)
    max_noise_mm: Mapped[float] = mapped_column(Float, nullable=False, default=18.0)
    units: Mapped[str] = mapped_column(String(16), nullable=False, default="mm")
    updated_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class AuditLog(Base):
    __tablename__ = "audit_log"
    __table_args__ = (Index("ix_audit_project_created", "project_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True
    )
    user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    action: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    entity_type: Mapped[str] = mapped_column(String(64), nullable=False)
    entity_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    details_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class RevokedToken(Base):
    __tablename__ = "revoked_tokens"

    jti: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=True, index=True
    )
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, index=True)
    revoked_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class ProjectMember(Base):
    __tablename__ = "project_members"
    __table_args__ = (Index("ix_project_members_proj_user", "project_id", "user_id", unique=True),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    role: Mapped[str] = mapped_column(String(24), nullable=False, default="viewer", server_default="viewer")
    invited_by: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)


class BackgroundJob(Base):
    __tablename__ = "background_jobs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=True, index=True
    )
    user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    job_type: Mapped[str] = mapped_column(String(48), nullable=False, index=True)
    status: Mapped[str] = mapped_column(String(24), nullable=False, default="queued", index=True)
    progress_pct: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    message: Mapped[str] = mapped_column(String(240), nullable=False, default="Queued")
    result_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    error_message: Mapped[str | None] = mapped_column(Text, nullable=True)
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow, onupdate=_utcnow)


class AiChatMessage(Base):
    __tablename__ = "ai_chat_messages"
    __table_args__ = (Index("ix_ai_chat_proj_created", "project_id", "created_at"),)

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=_uuid)
    project_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True
    )
    role: Mapped[str] = mapped_column(String(24), nullable=False, default="user")
    content: Mapped[str] = mapped_column(Text, nullable=False)
    metadata_json: Mapped[dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=_utcnow)
