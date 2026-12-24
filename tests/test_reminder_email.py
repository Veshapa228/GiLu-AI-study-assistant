"""Reminder email copy, the names it uses, and which requests count as a visit."""

from __future__ import annotations

import re
from datetime import UTC, date, datetime
from pathlib import Path

import pytest
from fastapi import FastAPI

from app.api.routers import api_router
from app.application.activity import BACKGROUND_REQUESTS, is_background_request
from app.application.reminders import in_sending_hours
from app.domain.enums import UiLanguage
from app.domain.exam_names import SUBJECT_NAMES, VARIANT_NAMES, exam_title
from app.domain.exam_topics import TOPICS
from app.domain.georgia_time import day_start, georgia_day
from app.email.reminder_email import (
    ReminderEmailContent,
    ReminderReason,
    UnfinishedTest,
    WeakTopic,
    reminder_email,
)

I18N = Path(__file__).resolve().parents[1] / "frontend" / "js" / "i18n"
STOP = "https://gilu.test/reminders.html?token=abc&lang=ka"
REASONS: tuple[ReminderReason, ...] = (
    UnfinishedTest("მათემატიკა 2026, ტესტი 1"),
    WeakTopic("პლანიმეტრია", "მათემატიკა"),
    None,
)
# "თქვენ" and polite verb endings, which reminders to students do not use.
POLITE = re.compile(r"თქვენ|გთხოვთ|\w+(?:ეთ|ათ|ოთ|ხართ)\b")
EMOJI = re.compile("[\U0001f000-\U0001faff\u2600-\u27bf]")


def _mail(
    language: UiLanguage = UiLanguage.EN, reason: ReminderReason = None, name: str = "ნინო"
) -> ReminderEmailContent:
    return reminder_email(
        language=language,
        display_name=name,
        reason=reason,
        action_url="https://gilu.test/exams.html?subject=math",
        stop_url=STOP,
    )


@pytest.mark.parametrize("language", list(UiLanguage))
@pytest.mark.parametrize("reason", REASONS)
def test_both_versions_have_one_button_and_a_stop_link(
    language: UiLanguage, reason: ReminderReason
) -> None:
    mail = _mail(language, reason)

    assert f'lang="{language.value}"' in mail.html_body
    assert re.findall(r'href="([^"]+)"', mail.html_body) == [
        "https://gilu.test/exams.html?subject=math",
        STOP.replace("&", "&amp;"),
    ]
    assert STOP in mail.text_body and "exams.html?subject=math" in mail.text_body
    assert "<img" not in mail.html_body and "url(" not in mail.html_body
    sizes = [int(size) for size in re.findall(r"font-size:(\d+)px", mail.html_body)]
    assert min(sizes) >= 16
    for text in (mail.subject, mail.text_body):
        assert "!" not in text
        assert not EMOJI.search(text)
    if language is UiLanguage.KA:
        assert not POLITE.search(mail.text_body)


def test_the_email_says_what_it_is_about() -> None:
    unfinished = _mail(reason=UnfinishedTest("Mathematics 2026, Test 1"))
    assert "Mathematics 2026, Test 1" in unfinished.subject
    assert "Mathematics 2026, Test 1" in unfinished.text_body
    weak = _mail(UiLanguage.KA, WeakTopic("პლანიმეტრია", "მათემატიკა"))
    assert "პლანიმეტრია" in weak.subject and "მათემატიკა" in weak.html_body


def test_user_values_are_escaped() -> None:
    mail = _mail(name='<script>alert("1")</script>', reason=UnfinishedTest("<b>x</b>\nBcc: a@b.c"))
    assert "<script>" not in mail.html_body and "&lt;script&gt;" in mail.html_body
    assert "<b>x</b>" not in mail.html_body
    assert "\n" not in mail.subject


def _translations(language: str) -> dict[str, str]:
    source = (I18N / f"{language}.js").read_text(encoding="utf-8")
    return dict(re.findall(r"^\s*'(national\.[\w.]+)':\s*'([^']*)'", source, re.MULTILINE))


@pytest.mark.parametrize(("language", "index"), [("en", 0), ("ka", 1)])
def test_exam_names_match_the_web_app(language: str, index: int) -> None:
    texts = _translations(language)
    assert set(SUBJECT_NAMES) == set(TOPICS)
    for key, names in SUBJECT_NAMES.items():
        assert names[index] == texts[f"national.subject.{key}"]
    for key, names in VARIANT_NAMES.items():
        assert names[index] == texts[f"national.variant.{key}"]
    number = exam_title("math", 2026, "3", UiLanguage(language))
    assert number.endswith(texts["national.variant"].replace("{number}", "3"))


def test_days_and_hours_follow_georgia() -> None:
    # 20:00 UTC is midnight in Georgia.
    assert georgia_day(datetime(2026, 12, 24, 19, 59, tzinfo=UTC)) == date(2026, 12, 24)
    assert georgia_day(datetime(2026, 12, 24, 20, 0, tzinfo=UTC)) == date(2026, 12, 25)
    assert day_start(date(2026, 12, 25)) == datetime(2026, 12, 24, 20, tzinfo=UTC)


@pytest.mark.parametrize(
    ("hour", "minute", "allowed"),
    [(12, 59, False), (13, 0, True), (15, 59, True), (16, 0, False)],  # UTC
)
def test_reminders_go_out_between_17_and_20_in_georgia(
    hour: int, minute: int, allowed: bool
) -> None:
    assert in_sending_hours(datetime(2026, 12, 24, hour, minute, tzinfo=UTC)) is allowed


def test_background_requests_are_real_endpoints() -> None:
    """A renamed polling endpoint would silently start to count as a visit."""
    app = FastAPI()
    app.include_router(api_router, prefix="/api/v1")
    sample = "123e4567-e89b-12d3-a456-426614174000"
    paths = {
        f"{method} {re.sub(r'{[^}]+}', sample, path)}"
        for path, operations in app.openapi()["paths"].items()
        for method in (name.upper() for name in operations)
    }
    for method, pattern in BACKGROUND_REQUESTS:
        expected = re.compile(f"{method} /api/v1{pattern}")
        assert any(expected.fullmatch(path) for path in paths), (method, pattern)


@pytest.mark.parametrize(
    ("method", "path", "background"),
    [
        ("GET", "/api/v1/social/messages/unread-count", True),
        ("GET", "/api/v1/notifications/unread-count", True),
        ("GET", "/api/v1/auth/me", False),
        ("POST", "/api/v1/documents", False),
        ("GET", "/api/v1/national-exams/progress", False),
    ],
)
def test_only_polling_is_background(method: str, path: str, background: bool) -> None:
    assert is_background_request(method, path) is background
