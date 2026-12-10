"""add_revoked_tokens

Revision ID: 0096a1b2c3d5
Revises: 0095a1b2c3d4
Create Date: 2026-12-08 08:48:00.000000

"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0096a1b2c3d5"
down_revision: str | Sequence[str] | None = "0095a1b2c3d4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Create revoked_tokens table for refresh token rotation and logout revocation."""
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if "revoked_tokens" not in inspector.get_table_names():
        op.create_table(
            "revoked_tokens",
            sa.Column("jti", sa.String(length=64), primary_key=True, nullable=False),
            sa.Column(
                "user_id",
                sa.String(length=36),
                sa.ForeignKey("users.id", ondelete="CASCADE"),
                nullable=True,
            ),
            sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
            sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=False),
        )
    op.create_index("ix_revoked_tokens_user_id", "revoked_tokens", ["user_id"], unique=False, if_not_exists=True)
    op.create_index("ix_revoked_tokens_expires_at", "revoked_tokens", ["expires_at"], unique=False, if_not_exists=True)


def downgrade() -> None:
    """Drop revoked_tokens table."""
    op.drop_index("ix_revoked_tokens_expires_at", table_name="revoked_tokens", if_exists=True)
    op.drop_index("ix_revoked_tokens_user_id", table_name="revoked_tokens", if_exists=True)
    op.drop_table("revoked_tokens")
