"""Addresses that asked not to get parent reports, kept apart from accounts.

Revision ID: e3b1f6a90c47
Revises: c7a4e19b52d8
Create Date: 2026-12-24 21:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "e3b1f6a90c47"
down_revision: str | Sequence[str] | None = "c7a4e19b52d8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "blocked_report_emails",
        sa.Column("email_hash", sa.String(length=64), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("email_hash", name=op.f("pk_blocked_report_emails")),
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_table("blocked_report_emails")
