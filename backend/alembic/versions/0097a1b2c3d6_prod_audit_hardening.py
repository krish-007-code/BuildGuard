"""prod_audit_hardening

Revision ID: 0097a1b2c3d6
Revises: 0096a1b2c3d5
Create Date: 2026-12-10 00:10:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0097a1b2c3d6"
down_revision: str | Sequence[str] | None = "0096a1b2c3d5"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _col_names(inspector: sa.Inspector, table: str) -> set[str]:
    if table not in inspector.get_table_names():
        return set()
    return {str(c["name"]) for c in inspector.get_columns(table)}


def upgrade() -> None:
    """Add production hardening columns and collaboration/background_jobs tables."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    user_cols = _col_names(inspector, "users")
    if user_cols:
        with op.batch_alter_table("users") as batch_op:
            if "email_verified" not in user_cols:
                batch_op.add_column(
                    sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.false())
                )
            if "failed_login_attempts" not in user_cols:
                batch_op.add_column(
                    sa.Column("failed_login_attempts", sa.Integer(), nullable=False, server_default="0")
                )
            if "locked_until" not in user_cols:
                batch_op.add_column(sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True))
            if "token_valid_after" not in user_cols:
                batch_op.add_column(sa.Column("token_valid_after", sa.DateTime(timezone=True), nullable=True))
            if "daily_ai_date" not in user_cols:
                batch_op.add_column(sa.Column("daily_ai_date", sa.String(length=16), nullable=True))
            if "daily_ai_count" not in user_cols:
                batch_op.add_column(sa.Column("daily_ai_count", sa.Integer(), nullable=False, server_default="0"))
            if "external_ai_consent" not in user_cols:
                batch_op.add_column(
                    sa.Column("external_ai_consent", sa.Boolean(), nullable=False, server_default=sa.false())
                )
            if "otp_code_hash" not in user_cols:
                batch_op.add_column(sa.Column("otp_code_hash", sa.String(length=128), nullable=True))
            if "otp_expires_at" not in user_cols:
                batch_op.add_column(sa.Column("otp_expires_at", sa.DateTime(timezone=True), nullable=True))
            if "otp_purpose" not in user_cols:
                batch_op.add_column(sa.Column("otp_purpose", sa.String(length=24), nullable=True))

    proj_cols = _col_names(inspector, "projects")
    if proj_cols:
        with op.batch_alter_table("projects") as batch_op:
            if "is_sample" not in proj_cols:
                batch_op.add_column(sa.Column("is_sample", sa.Boolean(), nullable=False, server_default=sa.false()))
            if "reconstruction_confidence" not in proj_cols:
                batch_op.add_column(sa.Column("reconstruction_confidence", sa.Float(), nullable=True))
            if "accuracy_note" not in proj_cols:
                batch_op.add_column(sa.Column("accuracy_note", sa.Text(), nullable=True))
        op.create_index("ix_projects_is_sample", "projects", ["is_sample"], unique=False, if_not_exists=True)
        op.execute(sa.text("UPDATE projects SET is_sample = is_demo WHERE is_demo IS TRUE"))

    defect_cols = _col_names(inspector, "defects")
    if defect_cols:
        with op.batch_alter_table("defects") as batch_op:
            if "confidence" not in defect_cols:
                batch_op.add_column(sa.Column("confidence", sa.Float(), nullable=False, server_default="0.5"))
            if "review_status" not in defect_cols:
                batch_op.add_column(
                    sa.Column("review_status", sa.String(length=24), nullable=False, server_default="unreviewed")
                )
        op.create_index("ix_defects_review_status", "defects", ["review_status"], unique=False, if_not_exists=True)

    if "project_members" not in tables:
        op.create_table(
            "project_members",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column(
                "project_id",
                sa.String(length=64),
                sa.ForeignKey("projects.id", ondelete="CASCADE"),
                nullable=False,
            ),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="CASCADE"), nullable=False),
            sa.Column("role", sa.String(length=24), nullable=False, server_default="viewer"),
            sa.Column(
                "invited_by",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="SET NULL"),
                nullable=True,
            ),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        )
    op.create_index(
        "ix_project_members_project_id",
        "project_members",
        ["project_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index("ix_project_members_user_id", "project_members", ["user_id"], unique=False, if_not_exists=True)
    op.create_index(
        "ix_project_members_proj_user", "project_members", ["project_id", "user_id"], unique=True, if_not_exists=True
    )

    if "background_jobs" not in tables:
        op.create_table(
            "background_jobs",
            sa.Column("id", sa.String(length=36), primary_key=True, nullable=False),
            sa.Column(
                "project_id",
                sa.String(length=64),
                sa.ForeignKey("projects.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column("user_id", sa.String(length=36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("job_type", sa.String(length=48), nullable=False),
            sa.Column("status", sa.String(length=24), nullable=False, server_default="queued"),
            sa.Column("progress_pct", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("message", sa.String(length=240), nullable=False, server_default="Queued"),
            sa.Column("result_json", sa.JSON(), nullable=False),
            sa.Column("error_message", sa.Text(), nullable=True),
            sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        )
    op.create_index(
        "ix_background_jobs_project_id",
        "background_jobs",
        ["project_id"],
        unique=False,
        if_not_exists=True,
    )
    op.create_index("ix_background_jobs_user_id", "background_jobs", ["user_id"], unique=False, if_not_exists=True)
    op.create_index("ix_background_jobs_job_type", "background_jobs", ["job_type"], unique=False, if_not_exists=True)
    op.create_index("ix_background_jobs_status", "background_jobs", ["status"], unique=False, if_not_exists=True)


def downgrade() -> None:
    """Revert production hardening schema additions."""
    op.drop_index("ix_background_jobs_status", table_name="background_jobs", if_exists=True)
    op.drop_index("ix_background_jobs_job_type", table_name="background_jobs", if_exists=True)
    op.drop_index("ix_background_jobs_user_id", table_name="background_jobs", if_exists=True)
    op.drop_index("ix_background_jobs_project_id", table_name="background_jobs", if_exists=True)
    op.drop_table("background_jobs")

    op.drop_index("ix_project_members_proj_user", table_name="project_members", if_exists=True)
    op.drop_index("ix_project_members_user_id", table_name="project_members", if_exists=True)
    op.drop_index("ix_project_members_project_id", table_name="project_members", if_exists=True)
    op.drop_table("project_members")

    op.drop_index("ix_defects_review_status", table_name="defects", if_exists=True)
    with op.batch_alter_table("defects") as batch_op:
        batch_op.drop_column("review_status")
        batch_op.drop_column("confidence")

    op.drop_index("ix_projects_is_sample", table_name="projects", if_exists=True)
    with op.batch_alter_table("projects") as batch_op:
        batch_op.drop_column("accuracy_note")
        batch_op.drop_column("reconstruction_confidence")
        batch_op.drop_column("is_sample")

    with op.batch_alter_table("users") as batch_op:
        batch_op.drop_column("otp_purpose")
        batch_op.drop_column("otp_expires_at")
        batch_op.drop_column("otp_code_hash")
        batch_op.drop_column("external_ai_consent")
        batch_op.drop_column("daily_ai_count")
        batch_op.drop_column("daily_ai_date")
        batch_op.drop_column("token_valid_after")
        batch_op.drop_column("locked_until")
        batch_op.drop_column("failed_login_attempts")
        batch_op.drop_column("email_verified")
