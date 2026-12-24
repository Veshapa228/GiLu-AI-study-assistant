"""Who keeps coming back to GiLu, for the admin page.

Only names, sign-up dates, days of use and the number of finished tests: never chats, answers or
messages. Administrators are left out. All days are calendar days in Georgia.
"""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.data.models.engagement import UserActivityDay
from app.data.models.study import NationalExamAttempt
from app.data.models.user import User
from app.domain.enums import UserRole
from app.domain.exceptions import ValidationError
from app.domain.georgia_time import day_start, georgia_day

DEFAULT_PERIOD_DAYS = 60
MAX_PERIOD_DAYS = 366
MAX_WEEKS = 12
EARLIEST, LATEST = date(2020, 1, 1), date(2100, 1, 1)
# (name of the measure, first and last day after sign-up that count)
RETURN_WINDOWS = ((1, 1, 1), (7, 7, 13), (14, 14, 20))
# Quiet for this many days: worth a look, and probably gone.
SLIPPING_AFTER_DAYS = 3
AWAY_AFTER_DAYS = 14

StudentStatus = Literal["slipping", "away", "active"]
_STATUS_ORDER: dict[StudentStatus, int] = {"slipping": 0, "away": 1, "active": 2}


@dataclass(frozen=True, slots=True)
class Student:
    id: uuid.UUID
    display_name: str
    username: str
    signed_up: date
    days: frozenset[date]
    tests_finished: int

    @property
    def last_active(self) -> date | None:
        return max(self.days, default=None)

    def quiet_days(self, today: date) -> int:
        """Days since the last visit, or since sign-up for someone who never came."""
        return max(0, (today - (self.last_active or self.signed_up)).days)

    def status(self, today: date) -> StudentStatus:
        quiet = self.quiet_days(today)
        if quiet >= AWAY_AFTER_DAYS:
            return "away"
        return "slipping" if quiet >= SLIPPING_AFTER_DAYS else "active"


@dataclass(frozen=True, slots=True)
class CameBack:
    day: int
    first_day: int
    last_day: int
    returned: int
    eligible: int


@dataclass(frozen=True, slots=True)
class WeekActivity:
    start: date
    end: date
    active: int
    signed_up: int


@dataclass(frozen=True, slots=True)
class ComingBackReport:
    first_day: date
    last_day: date
    today: date
    signed_up: int
    took_test: int
    active_today: int
    active_last_7_days: int
    came_back: list[CameBack]
    weeks: list[WeekActivity]
    students: list[Student]


def came_back(
    students: Sequence[Student], today: date, *, day: int, first_day: int, last_day: int
) -> CameBack:
    """How many students used GiLu again ``first_day`` to ``last_day`` days after signing up.

    Only students for whom all those days are over count, so newcomers do not lower the number.
    """
    eligible = [s for s in students if s.signed_up + timedelta(days=last_day) < today]
    returned = sum(
        any(first_day <= (active - s.signed_up).days <= last_day for active in s.days)
        for s in eligible
    )
    return CameBack(day, first_day, last_day, returned, len(eligible))


def weekly_activity(
    students: Sequence[Student], first_day: date, today: date
) -> list[WeekActivity]:
    """Active students in each week (Monday to Sunday), newest first, at most ``MAX_WEEKS``.

    Weeks before the first sign-up are left out; the current week is always there.
    """
    first_day = max(first_day, min((s.signed_up for s in students), default=today))
    weeks: list[WeekActivity] = []
    start = today - timedelta(days=today.weekday())
    while start + timedelta(days=6) >= first_day and len(weeks) < MAX_WEEKS:
        end = start + timedelta(days=6)
        weeks.append(
            WeekActivity(
                start=start,
                end=end,
                active=sum(any(start <= day <= end for day in s.days) for s in students),
                signed_up=sum(s.signed_up <= end for s in students),
            )
        )
        start -= timedelta(days=7)
    return weeks


def drifting_first(students: Sequence[Student], today: date) -> list[Student]:
    """Students who went quiet recently first, then those long gone, then the active ones.

    In each group the most recently seen come first: they are the easiest to win back.
    """
    return sorted(
        students,
        key=lambda s: (
            _STATUS_ORDER[s.status(today)],
            s.quiet_days(today),
            s.display_name.casefold(),
            str(s.id),
        ),
    )


def report(
    session: Session,
    *,
    first_day: date | None = None,
    last_day: date | None = None,
    now: datetime | None = None,
) -> ComingBackReport:
    today = georgia_day(now or datetime.now(UTC))
    last = last_day or today
    first = first_day or last - timedelta(days=DEFAULT_PERIOD_DAYS - 1)
    if not (EARLIEST <= first <= LATEST and EARLIEST <= last <= LATEST):
        raise ValidationError("Choose dates between 2020 and 2100.", details={"field": "from"})
    if first > last:
        raise ValidationError(
            "The first day must not be after the last day.", details={"field": "from"}
        )
    if (last - first).days >= MAX_PERIOD_DAYS:
        raise ValidationError("Choose at most one year.", details={"field": "from"})
    students = _students(session, first, last)
    week_ago = today - timedelta(days=6)
    return ComingBackReport(
        first_day=first,
        last_day=last,
        today=today,
        signed_up=len(students),
        took_test=sum(s.tests_finished > 0 for s in students),
        active_today=sum(today in s.days for s in students),
        active_last_7_days=sum(any(week_ago <= d <= today for d in s.days) for s in students),
        came_back=[
            came_back(students, today, day=day, first_day=start, last_day=end)
            for day, start, end in RETURN_WINDOWS
        ],
        weeks=weekly_activity(students, first, today),
        students=drifting_first(students, today),
    )


def _students(session: Session, first: date, last: date) -> list[Student]:
    """Everyone who signed up in the period, with their days of use, in one query."""
    days = (
        select(func.array_agg(UserActivityDay.day))
        .where(UserActivityDay.user_id == User.id)
        .correlate(User)
        .scalar_subquery()
    )
    tests = (
        select(func.count())
        .select_from(NationalExamAttempt)
        .where(NationalExamAttempt.user_id == User.id, NationalExamAttempt.status == "graded")
        .correlate(User)
        .scalar_subquery()
    )
    rows = session.execute(
        select(User.id, User.display_name, User.username, User.created_at, days, tests).where(
            User.role != UserRole.ADMIN.value,
            User.created_at >= day_start(first),
            User.created_at < day_start(last + timedelta(days=1)),
        )
    )
    return [
        Student(
            id=user_id,
            display_name=display_name,
            username=username,
            signed_up=georgia_day(created_at),
            days=frozenset(active_days or ()),
            tests_finished=finished,
        )
        for user_id, display_name, username, created_at, active_days, finished in rows
    ]
