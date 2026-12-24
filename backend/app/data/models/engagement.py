"""Weekly parent reports, study reminders and the days each student used GiLu."""

from __future__ import annotations

import uuid
from datetime import date, datetime

from sqlalchemy import (
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    String,
    Uuid,
    text,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.data.models.base import Base
from app.data.models.mixins import CreatedAtMixin, TimestampMixin
from app.domain.enums import UiLanguage


class ParentContact(TimestampMixin, Base):
    """The parent who gets a student's weekly report, only after confirming by email."""

    __tablename__ = "parent_contacts"
    __table_args__ = (
        CheckConstraint(
            f"language IN ('{UiLanguage.EN.value}', '{UiLanguage.KA.value}')",
            name="language_values",
        ),
        Index("ix_parent_contacts_email_lower", text("lower(email)")),
    )

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    # One parent per student.
    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    email: Mapped[str] = mapped_column(String(320), nullable=False)
    language: Mapped[str] = mapped_column(String(5), nullable=False)
    # In the links of every email, so the parent needs no account to confirm or stop them.
    token: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    invited_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # The parent said no. The address is then also in blocked_report_emails.
    stopped_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    last_report_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # After a failed delivery: do not try again before this time.
    retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class BlockedReportEmail(CreatedAtMixin, Base):
    """An address that asked not to be written to. Kept apart from accounts, so it stays blocked
    when the student changes the parent or deletes their account. Only a hash is stored."""

    __tablename__ = "blocked_report_emails"

    email_hash: Mapped[str] = mapped_column(String(64), primary_key=True)


class StudyReminder(TimestampMixin, Base):
    """A student's choice about reminder emails. No row means they were not asked yet."""

    __tablename__ = "study_reminders"

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False)
    # In the "stop reminders" link of every email, so it works without signing in.
    token: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    last_sent_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Reminders sent since the student last came back; they stop after a few.
    unanswered: Mapped[int] = mapped_column(
        Integer, nullable=False, default=0, server_default=text("0")
    )
    retry_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class UserActivityDay(Base):
    """A day (in Georgia) on which a student used GiLu, to see who keeps coming back."""

    __tablename__ = "user_activity_days"
    __table_args__ = (Index("ix_user_activity_days_day", "day"),)

    user_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True
    )
    day: Mapped[date] = mapped_column(Date, primary_key=True)
