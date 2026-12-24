"""When the weekly parent report goes out and what it contains."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta

from app.domain.exam_topics import TopicLoss
from app.domain.georgia_time import GEORGIA

SEND_HOUR = 18
# A worker that was down for longer than this skips the week instead of sending old news.
MAX_SLOT_AGE = timedelta(hours=24)
REPORT_DAYS = 7


def latest_slot(now: datetime) -> datetime:
    """The latest Sunday 18:00 in Georgia that has already come, in UTC."""
    local = now.astimezone(GEORGIA)
    days_since_sunday = (local.weekday() + 1) % 7
    slot = (local - timedelta(days=days_since_sunday)).replace(
        hour=SEND_HOUR, minute=0, second=0, microsecond=0
    )
    if slot > local:
        slot -= timedelta(days=7)
    return slot.astimezone(UTC)


def due_slot(now: datetime) -> datetime | None:
    """The slot whose reports may be sent now, or None outside the sending time."""
    slot = latest_slot(now)
    return slot if now - slot <= MAX_SLOT_AGE else None


@dataclass(frozen=True, slots=True)
class ExamResult:
    """A national exam test graded during the week."""

    subject: str
    year: int
    official: bool
    topic: str | None  # a practice test about this one topic
    percent: int
    score: int
    max_score: int


@dataclass(frozen=True, slots=True)
class SubjectChange:
    """The latest full test of a subject next to the one before it."""

    subject: str
    percent: int
    previous_percent: int


@dataclass(frozen=True, slots=True)
class WeeklyReport:
    student_name: str
    first_day: date
    last_day: date
    days_studied: int
    tests: list[ExamResult]
    changes: list[SubjectChange]
    weak_topics: list[TopicLoss]
