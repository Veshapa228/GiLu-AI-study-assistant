"""Calendar days and hours in Georgia, where the students are.

Georgia has been on UTC+4 all year since 2005 (no daylight saving time), so a fixed offset is
exact and needs no time zone database, which Windows and slim Docker images do not include.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta, timezone

GEORGIA = timezone(timedelta(hours=4), "Asia/Tbilisi")


def georgia_day(moment: datetime) -> date:
    """The calendar day in Georgia at this moment."""
    return moment.astimezone(GEORGIA).date()


def day_start(day: date) -> datetime:
    """Midnight in Georgia at the start of this day."""
    return datetime.combine(day, time.min, tzinfo=GEORGIA)
