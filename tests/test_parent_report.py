"""When the weekly parent report is due, and what the emails say."""

from __future__ import annotations

from datetime import UTC, date, datetime

import pytest

from app.domain.enums import UiLanguage
from app.domain.exam_topics import TopicLoss
from app.domain.georgia_time import GEORGIA
from app.domain.parent_report import (
    ExamResult,
    SubjectChange,
    WeeklyReport,
    due_slot,
    latest_slot,
)
from app.email.parent_report import (
    ParentEmail,
    invitation_email,
    report_content,
    report_email,
    safe_name,
)

STOP_URL = "http://app.test/parent-report.html?token=abc&action=stop"
BOTH = pytest.mark.parametrize("language", list(UiLanguage))


def georgia(day: int, hour: int, minute: int = 0) -> datetime:
    """A moment in December 2026 in Georgia; the 13th, 20th and 27th are Sundays."""
    return datetime(2026, 12, day, hour, minute, tzinfo=GEORGIA)


@pytest.mark.parametrize(
    ("now", "slot"),
    [
        (georgia(20, 17, 59), georgia(13, 18)),
        (georgia(20, 18), georgia(20, 18)),
        (georgia(20, 23, 59), georgia(20, 18)),
        (georgia(21, 9), georgia(20, 18)),
        (georgia(26, 23), georgia(20, 18)),
        # Already Sunday in Georgia, still Saturday in UTC.
        (datetime(2026, 12, 19, 21, 0, tzinfo=UTC), georgia(13, 18)),
        (datetime(2026, 12, 20, 14, 0, tzinfo=UTC), georgia(20, 18)),
    ],
)
def test_latest_slot(now: datetime, slot: datetime) -> None:
    assert latest_slot(now) == slot


def test_reports_go_out_for_a_day_only() -> None:
    assert due_slot(georgia(20, 17, 59)) is None
    assert due_slot(georgia(20, 18)) == georgia(20, 18)
    assert due_slot(georgia(21, 18)) == georgia(20, 18)
    assert due_slot(georgia(21, 18, 1)) is None


def weekly(
    *,
    name: str = "Nino",
    days: int = 4,
    tests: list[ExamResult] | None = None,
    changes: list[SubjectChange] | None = None,
    weak: list[TopicLoss] | None = None,
) -> WeeklyReport:
    return WeeklyReport(
        student_name=name,
        first_day=date(2026, 12, 14),
        last_day=date(2026, 12, 20),
        days_studied=days,
        tests=tests or [],
        changes=changes or [],
        weak_topics=weak or [],
    )


def math(percent: int, score: int, *, topic: str | None = None) -> ExamResult:
    return ExamResult(
        subject="math",
        year=2025,
        official=topic is None,
        topic=topic,
        percent=percent,
        score=score,
        max_score=50,
    )


GEOMETRY = TopicLoss(subject="math", topic="plane_geometry", lost=6, points=10, tasks=4)
FULL = weekly(
    tests=[math(62, 31), math(40, 20, topic="plane_geometry")],
    changes=[SubjectChange("math", 62, 55)],
    weak=[GEOMETRY],
)


def as_email(report: WeeklyReport, language: UiLanguage) -> ParentEmail:
    return report_email(report_content(report, language), language=language, stop_url=STOP_URL)


def test_full_report_in_english() -> None:
    email = as_email(FULL, UiLanguage.EN)

    assert email.subject == "Weekly study report: Nino, 14–20 December"
    for text in (
        "Nino studied in GiLu on 4 of the last 7 days.",
        "Mathematics, 2025 national exam test: 62% of the points (31 out of 50)",
        "Mathematics, practice test on one topic, Plane geometry: 40% of the points",
        "55% of the points in the previous test, 62% in the latest one. "
        "That is 7 percentage points higher.",
        "Plane geometry (Mathematics): 6 of 10 points lost",
        "ask Nino to explain one task to you on this topic: Plane geometry (Mathematics)",
        "Stop these emails",
    ):
        assert text in email.text_body
        assert text in email.html_body
    assert STOP_URL in email.text_body
    assert STOP_URL.replace("&", "&amp;") in email.html_body


def test_full_report_in_georgian() -> None:
    email = as_email(FULL, UiLanguage.KA)

    assert "14–20 დეკემბერი" in email.subject
    assert 'lang="ka"' in email.html_body
    for text in (
        "ბოლო 7 დღიდან Nino GiLu-ში 4 დღეს მეცადინეობდა.",
        "ქულების 62% (50-დან 31)",
        "შედეგი 7 პროცენტული პუნქტით მაღალია.",
        "პლანიმეტრია (მათემატიკა): 10 ქულიდან დაიკარგა 6",
        "აღარ მსურს ამ წერილების მიღება",
    ):
        assert text in email.text_body
        assert text in email.html_body


def test_a_quiet_week_is_said_plainly_and_keeps_known_topics() -> None:
    quiet = as_email(weekly(days=0, weak=[GEOMETRY]), UiLanguage.EN).text_body
    assert "There were no study days and no finished tests in GiLu this week." in quiet
    assert "Plane geometry (Mathematics): 6 of 10 points lost" in quiet
    assert "0 of the last" not in quiet

    nothing = report_content(weekly(days=0), UiLanguage.EN)
    assert [section.title for section in nothing.sections] == ["This week", "How you can help"]

    no_tests = as_email(weekly(days=2), UiLanguage.EN).text_body
    assert "No tests were finished this week." in no_tests


@pytest.mark.parametrize(
    ("latest", "result"),
    [(55, "The result is the same."), (54, "That is 1 percentage point lower.")],
)
def test_change_against_the_previous_test(latest: int, result: str) -> None:
    report = weekly(tests=[math(latest, 27)], changes=[SubjectChange("math", latest, 55)])
    assert result in as_email(report, UiLanguage.EN).text_body


def test_period_over_two_months() -> None:
    report = WeeklyReport("Nino", date(2026, 12, 28), date(2027, 1, 3), 1, [], [], [])
    assert report_content(report, UiLanguage.EN).period == "28 December – 3 January"
    assert report_content(report, UiLanguage.KA).period == "28 დეკემბერი – 3 იანვარი"


@BOTH
def test_invitation_has_both_links(language: UiLanguage) -> None:
    confirm = "http://app.test/parent-report.html?token=abc&action=confirm"
    email = invitation_email(
        language=language, student_name="ნინო", confirm_url=confirm, stop_url=STOP_URL
    )
    assert "ნინო" in email.subject
    for url in (confirm, STOP_URL):
        assert url in email.text_body
        assert f'href="{url.replace("&", "&amp;")}"' in email.html_body


@BOTH
def test_names_are_escaped_and_kept_on_one_line(language: UiLanguage) -> None:
    evil = 'Ni<img src=x onerror=alert(1)>"\r\nBcc: someone'
    emails = [
        as_email(weekly(name=evil), language),
        invitation_email(
            language=language, student_name=evil, confirm_url="http://a.test", stop_url=STOP_URL
        ),
    ]
    for email in emails:
        assert "<img" not in email.html_body
        assert "&lt;img" in email.html_body
        assert "\n" not in email.subject
        assert "\r" not in email.subject


@BOTH
def test_emails_are_calm_and_load_nothing(language: UiLanguage) -> None:
    emails = [
        as_email(FULL, language),
        as_email(weekly(days=0), language),
        invitation_email(
            language=language, student_name="Nino", confirm_url="http://a.test", stop_url=STOP_URL
        ),
    ]
    for email in emails:
        assert "!" not in email.subject + email.text_body
        assert "<img" not in email.html_body
        assert "url(" not in email.html_body


def test_names_that_look_like_links_are_replaced() -> None:
    for name in ("Win at evil.example", "https://evil", "a@b", "\u202e", " "):
        assert safe_name(name, UiLanguage.EN) == "A student"
        assert safe_name(name, UiLanguage.KA) == "მოსწავლე"
    assert safe_name("Nino B. K.", UiLanguage.EN) == "Nino B. K."
    assert len(safe_name("x" * 100, UiLanguage.EN)) == 60
