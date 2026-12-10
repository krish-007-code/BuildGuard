"""goal_upgrades

Revision ID: 0098a1b2c3d7
Revises: 0097a1b2c3d6
Create Date: 2026-12-10 12:00:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0098a1b2c3d7"
down_revision: str | Sequence[str] | None = "0097a1b2c3d6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _col_names(inspector: sa.Inspector, table: str) -> set[str]:
    if table not in inspector.get_table_names():
        return set()
    return {str(c["name"]) for c in inspector.get_columns(table)}


def upgrade() -> None:
    """Add Defect element/level linking & assignment, Project BOQ rate overrides, and AI chat history."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    tables = set(inspector.get_table_names())

    project_cols = _col_names(inspector, "projects")
    if project_cols and "boq_rates_json" not in project_cols:
        with op.batch_alter_table("projects") as batch_op:
            batch_op.add_column(
                sa.Column("boq_rates_json", sa.JSON(), nullable=False, server_default=sa.text("'{}'"))
            )

    defect_cols = _col_names(inspector, "defects")
    if defect_cols:
        with op.batch_alter_table("defects") as batch_op:
            if "element_id" not in defect_cols:
                batch_op.add_column(sa.Column("element_id", sa.String(length=64), nullable=True))
                batch_op.create_foreign_key(
                    "fk_defects_element_id", "elements", ["element_id"], ["id"], ondelete="SET NULL"
                )
                batch_op.create_index("ix_defects_element_id", ["element_id"], unique=False)
            if "level_id" not in defect_cols:
                batch_op.add_column(sa.Column("level_id", sa.String(length=64), nullable=True))
                batch_op.create_foreign_key(
                    "fk_defects_level_id", "levels", ["level_id"], ["id"], ondelete="SET NULL"
                )
                batch_op.create_index("ix_defects_level_id", ["level_id"], unique=False)
            if "assigned_to" not in defect_cols:
                batch_op.add_column(sa.Column("assigned_to", sa.String(length=120), nullable=True))

    if "ai_chat_messages" not in tables:
        op.create_table(
            "ai_chat_messages",
            sa.Column("id", sa.String(length=36), nullable=False),
            sa.Column("project_id", sa.String(length=64), nullable=False),
            sa.Column("user_id", sa.String(length=36), nullable=True),
            sa.Column("role", sa.String(length=24), nullable=False),
            sa.Column("content", sa.Text(), nullable=False),
            sa.Column("metadata_json", sa.JSON(), nullable=False),
            sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
            sa.ForeignKeyConstraint(["project_id"], ["projects.id"], ondelete="CASCADE"),
            sa.ForeignKeyConstraint(["user_id"], ["users.id"], ondelete="SET NULL"),
            sa.PrimaryKeyConstraint("id"),
        )
        with op.batch_alter_table("ai_chat_messages") as batch_op:
            batch_op.create_index("ix_ai_chat_messages_project_id", ["project_id"], unique=False)
            batch_op.create_index("ix_ai_chat_messages_user_id", ["user_id"], unique=False)
            batch_op.create_index("ix_ai_chat_proj_created", ["project_id", "created_at"], unique=False)


def downgrade() -> None:
    """Revert goal_upgrades schema additions."""
    op.drop_table("ai_chat_messages")
    with op.batch_alter_table("defects") as batch_op:
        batch_op.drop_column("assigned_to")
        batch_op.drop_index("ix_defects_level_id")
        batch_op.drop_column("level_id")
        batch_op.drop_index("ix_defects_element_id")
        batch_op.drop_column("element_id")
    with op.batch_alter_table("projects") as batch_op:
        batch_op.drop_column("boq_rates_json")
