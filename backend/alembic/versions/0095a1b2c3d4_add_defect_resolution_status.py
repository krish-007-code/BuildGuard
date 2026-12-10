"""add_defect_resolution_status

Revision ID: 0095a1b2c3d4
Revises: 0094e6d06005
Create Date: 2026-12-07 23:05:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0095a1b2c3d4"
down_revision: str | Sequence[str] | None = "0094e6d06005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Add resolution_status tracking column on defects."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    cols = {c["name"] for c in inspector.get_columns("defects")}
    if "resolution_status" not in cols:
        op.add_column(
            "defects",
            sa.Column("resolution_status", sa.String(length=24), nullable=False, server_default="open"),
        )
    op.create_index("ix_defects_resolution_status", "defects", ["resolution_status"], unique=False, if_not_exists=True)


def downgrade() -> None:
    """Remove resolution_status tracking column from defects."""
    op.drop_index("ix_defects_resolution_status", table_name="defects", if_exists=True)
    op.drop_column("defects", "resolution_status")
