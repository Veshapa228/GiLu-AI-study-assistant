"""The study reminder email in English and Georgian.

Same table layout and rules as ``templates.py`` (inline styles, no remote images, every value
escaped), with larger text. The Georgian speaks to the student as "შენ".
"""

from __future__ import annotations

import html
from dataclasses import dataclass

from app.domain.enums import UiLanguage
from app.email.templates import (
    _BORDER,
    _BRAND,
    _BRAND_DARK,
    _FONT,
    _MUTED,
    _PAGE,
    _TEXT,
    APP_NAME,
)


@dataclass(frozen=True, slots=True)
class UnfinishedTest:
    """A test the student started and did not hand in."""

    title: str


@dataclass(frozen=True, slots=True)
class WeakTopic:
    """The topic that cost the student the most points in the latest tests."""

    topic: str
    subject: str


# What the reminder is about; None is a plain invitation to take a test.
ReminderReason = UnfinishedTest | WeakTopic | None


@dataclass(frozen=True, slots=True)
class ReminderEmailContent:
    subject: str
    text_body: str
    html_body: str


@dataclass(frozen=True, slots=True)
class _Copy:
    subject: str
    heading: str
    greeting: str
    intro: str
    button: str
    why: str
    stop: str


def _english(name: str, reason: ReminderReason) -> _Copy:
    match reason:
        case UnfinishedTest(title=title):
            subject = f"Unfinished test: {title}"
            heading = "You have an unfinished test"
            intro = (
                f"You started this test and have not handed it in yet: {title}. "
                "You can carry on and see your result."
            )
            button = "Continue the test"
        case WeakTopic(topic=topic, subject=school_subject):
            subject = f"{school_subject}: practise “{topic}”"
            heading = "Where you lose the most points"
            intro = (
                f"In your latest tests you lost the most points in this topic: {topic} "
                f"({school_subject}). One practice test will show you what to go over again."
            )
            button = "Choose a practice test"
        case None:
            subject = "One practice test for the national exams"
            heading = "Take one test"
            intro = (
                "Choose a subject and do one practice test. At the end you will see which tasks "
                "cost you points and what to go over again."
            )
            button = "Choose a test"
    return _Copy(
        subject=subject,
        heading=heading,
        greeting=f"Hi {name},",
        intro=intro,
        button=button,
        why=(
            f"You get this email because you turned on reminders in {APP_NAME}. "
            "We send at most one every 3 days."
        ),
        stop="Stop these reminders",
    )


def _georgian(name: str, reason: ReminderReason) -> _Copy:
    match reason:
        case UnfinishedTest(title=title):
            subject = f"დაუმთავრებელი ტესტი: {title}"
            heading = "დაუმთავრებელი ტესტი გაქვს"
            intro = (
                f"ეს ტესტი დაწყებული გაქვს და ჯერ არ ჩაგიბარებია: {title}. "
                "შეგიძლია გააგრძელო და შედეგი ნახო."
            )
            button = "ტესტის გაგრძელება"
        case WeakTopic(topic=topic, subject=school_subject):
            subject = f"{school_subject}: ივარჯიშე თემაში „{topic}“"
            heading = "თემა, რომელშიც ყველაზე მეტ ქულას კარგავ"
            intro = (
                f"ბოლო ტესტებში ყველაზე მეტი ქულა ამ თემაში დაკარგე: {topic} "
                f"({school_subject}). ერთი სავარჯიშო ტესტი გაჩვენებს, რა უნდა გაიმეორო."
            )
            button = "სავარჯიშო ტესტის არჩევა"
        case None:
            subject = "ერთი სავარჯიშო ტესტი ეროვნული გამოცდებისთვის"
            heading = "გააკეთე ერთი ტესტი"
            intro = (
                "აირჩიე საგანი და გააკეთე ერთი სავარჯიშო ტესტი. ბოლოს ნახავ, რომელ "
                "დავალებებში დაკარგე ქულები და რა უნდა გაიმეორო."
            )
            button = "ტესტის არჩევა"
    return _Copy(
        subject=subject,
        heading=heading,
        greeting=f"გამარჯობა, {name}.",
        intro=intro,
        button=button,
        why=(
            f"ამ წერილს იმიტომ იღებ, რომ {APP_NAME}-ში შეხსენებები ჩართე. "
            "სამ დღეში ერთ წერილზე მეტს არ გიგზავნით."
        ),
        stop="შეხსენებების გამორთვა",
    )


def _text_body(copy: _Copy, action_url: str, stop_url: str) -> str:
    return (
        f"{copy.greeting}\n\n"
        f"{copy.intro}\n\n"
        f"{copy.button}:\n{action_url}\n\n"
        f"--\n{copy.why}\n\n"
        f"{copy.stop}:\n{stop_url}\n"
    )


def _html_body(copy: _Copy, action_url: str, stop_url: str, language: UiLanguage) -> str:
    e = html.escape
    paragraph = f"font-size:16px;line-height:1.6;font-family:{_FONT};"
    return f"""<!DOCTYPE html>
<html lang="{language.value}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>{e(copy.subject)}</title>
</head>
<body style="margin:0;padding:0;background:{_PAGE};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" \
style="background:{_PAGE};">
<tr><td align="center" style="padding:32px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" \
style="max-width:560px;background:#ffffff;border:1px solid {_BORDER};border-radius:16px;\
overflow:hidden;font-family:{_FONT};">
<tr><td style="background:{_BRAND};padding:20px 24px;">
<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
<td style="width:32px;height:32px;background:{_BRAND_DARK};border-radius:8px;text-align:center;\
vertical-align:middle;color:#ffffff;font-size:16px;font-weight:700;font-family:{_FONT};">G</td>
<td style="padding-left:12px;color:#ffffff;font-size:17px;font-weight:600;\
font-family:{_FONT};">{e(APP_NAME)}</td>
</tr></table>
</td></tr>
<tr><td style="padding:32px 24px 8px;">
<h1 style="margin:0 0 16px;font-size:22px;line-height:1.3;color:{_TEXT};font-weight:700;\
font-family:{_FONT};">{e(copy.heading)}</h1>
<p style="margin:0 0 12px;color:{_TEXT};{paragraph}">{e(copy.greeting)}</p>
<p style="margin:0 0 24px;color:{_TEXT};{paragraph}">{e(copy.intro)}</p>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 24px;">
<tr><td style="border-radius:999px;background:{_BRAND};">
<a href="{e(action_url)}" target="_blank" style="display:inline-block;padding:13px 28px;\
font-size:16px;font-weight:600;color:#ffffff;text-decoration:none;border-radius:999px;\
font-family:{_FONT};">{e(copy.button)}</a>
</td></tr></table>
</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid {_BORDER};">
<p style="margin:0 0 8px;color:{_MUTED};{paragraph}">{e(copy.why)}</p>
<p style="margin:0;{paragraph}"><a href="{e(stop_url)}" target="_blank" \
style="color:{_BRAND};">{e(copy.stop)}</a></p>
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
"""


def reminder_email(
    *,
    language: UiLanguage,
    display_name: str,
    reason: ReminderReason,
    action_url: str,
    stop_url: str,
) -> ReminderEmailContent:
    build = _georgian if language is UiLanguage.KA else _english
    copy = build(display_name, reason)
    return ReminderEmailContent(
        # A line break in a header would be rejected by the mail library.
        subject=" ".join(copy.subject.split()),
        text_body=_text_body(copy, action_url, stop_url),
        html_body=_html_body(copy, action_url, stop_url, language),
    )
