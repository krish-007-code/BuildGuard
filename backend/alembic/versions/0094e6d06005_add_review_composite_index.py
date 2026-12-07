"""add_review_composite_index

Revision ID: 0094e6d06005
Revises: 92f13d7f9753
Create Date: 2026-12-07 17:05:32.496143

"""

from collections.abc import Sequence

from alembic import op

# revision identifiers, used by Alembic.
revision: str = "0094e6d06005"
down_revision: str | Sequence[str] | None = "92f13d7f9753"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_index(
        "ix_reviews_project_element",
        "reviews",
        ["project_id", "element_id"],
        unique=False,
        if_not_exists=True,
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_reviews_project_element", table_name="reviews", if_exists=True)
