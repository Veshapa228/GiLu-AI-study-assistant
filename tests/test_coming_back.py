"""The numbers on the admin page's "Coming back" section."""

from __future__ import annotations

import uuid
from datetime import date, timedelta

import pytest

from app.application.coming_back import (
    RETURN_WINDOWS,
    Student,
    came_back,
    drifting_first,
    weekly_activity,
)

TODAY = date(2026, 12, 24)  # a Thursday


def _student(signed_up_ago: int, *active: int, name: str = "s", tests: int = 0) -> Student:
    """``active`` are days after sign-up."""
    signed_up = TODAY - timedelta(days=signed_up_ago)
    return Student(
        id=uuid.uuid4(),
        display_name=name,
        username=name,
        signed_up=signed_up,
        days=frozenset(signed_up + timedelta(days=n) for n in active),
        tests_finished=tests,
    )


def _numbers(students: list[Student]) -> list[tuple[int, int]]:
    return [
        (result.returned, result.eligible)
        for result in (
            came_back(students, TODAY, day=day, first_day=first, last_day=last)
            for day, first, last in RETURN_WINDOWS
        )
    ]


@pytest.mark.parametrize(
    ("active", "expected"),
    [
        ((0,), [0, 0, 0]),
        ((0, 1), [1, 0, 0]),
        ((0, 2, 6), [0, 0, 0]),
        ((0, 7), [0, 1, 0]),
        ((0, 13), [0, 1, 0]),
        ((0, 14), [0, 0, 1]),
        ((0, 20), [0, 0, 1]),
        ((0, 21), [0, 0, 0]),
    ],
)
def test_which_days_count(active: tuple[int, ...], expected: list[int]) -> None:
    assert _numbers([_student(40, *active)]) == [(returned, 1) for returned in expected]


@pytest.mark.parametrize(
    ("signed_up_ago", "eligible"),
    [
        (0, [0, 0, 0]),
        (1, [0, 0, 0]),  # day 1 is today and not over
        (2, [1, 0, 0]),
        (13, [1, 0, 0]),
        (14, [1, 1, 0]),
        (20, [1, 1, 0]),
        (21, [1, 1, 1]),
    ],
)
def test_students_too_new_to_tell_are_left_out(signed_up_ago: int, eligible: list[int]) -> None:
    everyday = _student(signed_up_ago, *range(signed_up_ago + 1))
    # Being active already does not count either while the group is incomplete.
    assert _numbers([everyday]) == [(count, count) for count in eligible]


def test_nobody_at_all() -> None:
    assert _numbers([]) == [(0, 0)] * 3


def test_weeks_run_monday_to_sunday_and_newest_first() -> None:
    old = _student(10, 0, 10)  # signed up on Monday 14 December, active today
    new = _student(1, 0)
    weeks = weekly_activity([old, new], TODAY - timedelta(days=10), TODAY)

    assert [(w.start, w.end) for w in weeks] == [
        (date(2026, 12, 21), date(2026, 12, 27)),
        (date(2026, 12, 14), date(2026, 12, 20)),
    ]
    assert [(w.active, w.signed_up) for w in weeks] == [(2, 2), (1, 1)]
    year_ago = TODAY - timedelta(days=365)
    assert weekly_activity([old, new], year_ago, TODAY) == weeks  # none before the first sign-up
    assert len(weekly_activity([_student(300)], year_ago, TODAY)) == 12
    assert [(w.active, w.signed_up) for w in weekly_activity([], year_ago, TODAY)] == [(0, 0)]


def test_drifting_students_come_first() -> None:
    students = [
        _student(30, 30, name="today"),
        _student(30, 10, name="gone 20 days"),
        _student(30, 27, name="quiet 3 days"),
        _student(30, 17, name="quiet 13 days"),
        _student(30, 16, name="gone 14 days"),
        _student(40, name="never came"),
        _student(0, name="new, not opened"),
    ]
    assert [s.display_name for s in drifting_first(students, TODAY)] == [
        "quiet 3 days",
        "quiet 13 days",
        "gone 14 days",
        "gone 20 days",
        "never came",
        "new, not opened",
        "today",
    ]
