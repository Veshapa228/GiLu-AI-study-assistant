"""Parent reports, study reminders and activity days.

Revision ID: c7a4e19b52d8
Revises: 5b8e3c7d1a94
Create Date: 2026-12-24 12:00:00

"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

# revision identifiers, used by Alembic.
revision: str = "c7a4e19b52d8"
down_revision: str | Sequence[str] | None = "5b8e3c7d1a94"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _timestamps() -> list[sa.Column[object]]:
    return [
        sa.Column(name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False)
        for name in ("created_at", "updated_at")
    ]


def upgrade() -> None:
    """Upgrade schema."""
    op.create_table(
        "parent_contacts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("email", sa.String(length=320), nullable=False),
        sa.Column("language", sa.String(length=5), nullable=False),
        sa.Column("token", sa.String(length=64), nullable=False),
        sa.Column("invited_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("confirmed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("stopped_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_report_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("retry_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.CheckConstraint(
            "language IN ('en', 'ka')", name=op.f("ck_parent_contacts_language_values")
        ),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_parent_contacts_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_parent_contacts")),
        sa.UniqueConstraint("token", name=op.f("uq_parent_contacts_token")),
        sa.UniqueConstraint("user_id", name=op.f("uq_parent_contacts_user_id")),
    )
    op.create_index("ix_parent_contacts_email_lower", "parent_contacts", [sa.text("lower(email)")])
    op.create_table(
        "study_reminders",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("token", sa.String(length=64), nullable=False),
        sa.Column("last_sent_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("unanswered", sa.Integer(), server_default=sa.text("0"), nullable=False),
        sa.Column("retry_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_study_reminders_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_study_reminders")),
        sa.UniqueConstraint("token", name=op.f("uq_study_reminders_token")),
    )
    op.create_table(
        "user_activity_days",
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.ForeignKeyConstraint(
            ["user_id"],
            ["users.id"],
            name=op.f("fk_user_activity_days_user_id_users"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("user_id", "day", name=op.f("pk_user_activity_days")),
    )
    op.create_index("ix_user_activity_days_day", "user_activity_days", ["day"])
    # Days already known from saved study work, so the numbers do not start from nothing.
    op.execute(
        """
        INSERT INTO user_activity_days (user_id, day)
        SELECT user_id, (created_at AT TIME ZONE 'Asia/Tbilisi')::date FROM study_events
        UNION
        SELECT user_id, (created_at AT TIME ZONE 'Asia/Tbilisi')::date FROM national_exam_attempts
        """
    )


def downgrade() -> None:
    """Downgrade schema."""
    op.drop_index("ix_user_activity_days_day", table_name="user_activity_days")
    op.drop_table("user_activity_days")
    op.drop_table("study_reminders")
    op.drop_index("ix_parent_contacts_email_lower", table_name="parent_contacts")
    op.drop_table("parent_contacts")
