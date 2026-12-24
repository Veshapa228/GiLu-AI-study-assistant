"""The invitation to a parent and the weekly report, in English and Georgian.

The report's text is built once (``report_content``) and used three ways: the HTML email, the
plain-text email and the student's preview in Settings. So the preview is what the parent gets.
Student names are only used where Georgian needs no case ending, because names cannot be
declined reliably.
"""

from __future__ import annotations

import html
import re
import unicodedata
from dataclasses import dataclass
from datetime import date

from app.domain.enums import UiLanguage
from app.domain.exam_names import subject_name
from app.domain.exam_topics import topic_name
from app.domain.parent_report import REPORT_DAYS, ExamResult, SubjectChange, WeeklyReport
from app.email.templates import _BORDER, _BRAND, _FONT, _MUTED, _PAGE, _TEXT, APP_NAME

# (English, Georgian), January first
_MONTHS = (
    ("January", "იანვარი"),
    ("February", "თებერვალი"),
    ("March", "მარტი"),
    ("April", "აპრილი"),
    ("May", "მაისი"),
    ("June", "ივნისი"),
    ("July", "ივლისი"),
    ("August", "აგვისტო"),
    ("September", "სექტემბერი"),
    ("October", "ოქტომბერი"),
    ("November", "ნოემბერი"),
    ("December", "დეკემბერი"),
)

NAME_MAX = 60
# Mail programs turn these into links, so a "name" could advertise a website to strangers.
_LINK_LIKE = re.compile(r"[/@\\]|\w\.\w{2,}", re.UNICODE)


@dataclass(frozen=True, slots=True)
class ParentEmail:
    subject: str
    text_body: str
    html_body: str


@dataclass(frozen=True, slots=True)
class ReportSection:
    title: str
    paragraphs: tuple[str, ...] = ()
    items: tuple[str, ...] = ()


@dataclass(frozen=True, slots=True)
class ReportContent:
    subject: str
    heading: str
    period: str
    sections: tuple[ReportSection, ...]


def safe_name(display_name: str, language: UiLanguage) -> str:
    """The student's name on one line, or a neutral word if it looks like a link."""
    visible = "".join(
        " " if ch.isspace() else ch
        for ch in display_name
        if ch.isspace() or not unicodedata.category(ch).startswith("C")
    )
    name = " ".join(visible.split())
    if not name or _LINK_LIKE.search(name):
        return "მოსწავლე" if language is UiLanguage.KA else "A student"
    return name if len(name) <= NAME_MAX else name[: NAME_MAX - 1].rstrip() + "…"


def _period(first: date, last: date, language: UiLanguage) -> str:
    ka = language is UiLanguage.KA
    end = f"{last.day} {_MONTHS[last.month - 1][ka]}"
    if first.month == last.month:
        return f"{first.day}–{end}"
    return f"{first.day} {_MONTHS[first.month - 1][ka]} – {end}"


# ---- The report ---------------------------------------------------------------------------------


def _test_line(test: ExamResult, language: UiLanguage) -> str:
    subject = subject_name(test.subject, language)
    topic = topic_name(test.subject, test.topic, language) if test.topic else None
    if language is UiLanguage.KA:
        if test.official:
            kind = f"{test.year} წლის ეროვნული გამოცდის ტესტი"
        else:
            kind = f"სავარჯიშო ტესტი თემაზე „{topic}“" if topic else "სავარჯიშო ტესტი"
        return f"{subject}, {kind}: ქულების {test.percent}% ({test.max_score}-დან {test.score})"
    if test.official:
        kind = f"{test.year} national exam test"
    else:
        kind = f"practice test on one topic, {topic}" if topic else "practice test"
    return (
        f"{subject}, {kind}: {test.percent}% of the points ({test.score} out of {test.max_score})"
    )


def _change_line(change: SubjectChange, language: UiLanguage) -> str:
    subject = subject_name(change.subject, language)
    difference = change.percent - change.previous_percent
    if language is UiLanguage.KA:
        if difference:
            size = f"{abs(difference)} პროცენტული პუნქტით"
            result = f"შედეგი {size} {'მაღალია' if difference > 0 else 'დაბალია'}."
        else:
            result = "შედეგი არ შეცვლილა."
        return (
            f"{subject}: წინა ტესტში ქულების {change.previous_percent}%, "
            f"ბოლო ტესტში {change.percent}%. {result}"
        )
    if difference:
        unit = "percentage point" if abs(difference) == 1 else "percentage points"
        result = f"That is {abs(difference)} {unit} {'higher' if difference > 0 else 'lower'}."
    else:
        result = "The result is the same."
    return (
        f"{subject}: {change.previous_percent}% of the points in the previous test, "
        f"{change.percent}% in the latest one. {result}"
    )


def _week_sections(report: WeeklyReport, name: str, language: UiLanguage) -> list[ReportSection]:
    ka = language is UiLanguage.KA
    if not report.days_studied and not report.tests:
        return [
            ReportSection(
                title="ეს კვირა" if ka else "This week",
                paragraphs=(
                    (
                        "ამ კვირაში GiLu-ში მეცადინეობა და დასრულებული ტესტი არ ყოფილა.",
                        "სკოლაში, მასწავლებელთან ან წიგნით მეცადინეობა აქ არ ჩანს.",
                    )
                    if ka
                    else (
                        "There were no study days and no finished tests in GiLu this week.",
                        "Study at school, with a teacher or from books is not shown here.",
                    )
                ),
            )
        ]
    days = report.days_studied
    sections = [
        ReportSection(
            title="სწავლის დღეები" if ka else "Study days",
            paragraphs=(
                f"ბოლო {REPORT_DAYS} დღიდან {name} GiLu-ში {days} დღეს მეცადინეობდა."
                if ka
                else f"{name} studied in GiLu on {days} of the last {REPORT_DAYS} days.",
            ),
        )
    ]
    tests_title = "ამ კვირაში დასრულებული ტესტები" if ka else "Tests finished this week"
    if report.tests:
        sections.append(
            ReportSection(
                title=tests_title,
                paragraphs=(
                    "პროცენტი აჩვენებს, შესაძლო ქულების რა ნაწილი დაგროვდა. "
                    "100% ნიშნავს, რომ არც ერთი ქულა არ დაკარგულა."
                    if ka
                    else "The percentage shows how many of the possible points were earned. "
                    "100% means that no points were lost.",
                ),
                items=tuple(_test_line(test, language) for test in report.tests),
            )
        )
    else:
        sections.append(
            ReportSection(
                title=tests_title,
                paragraphs=(
                    "ამ კვირაში დასრულებული ტესტი არ არის."
                    if ka
                    else "No tests were finished this week.",
                ),
            )
        )
    if report.changes:
        sections.append(
            ReportSection(
                title="შედარება წინა ტესტთან" if ka else "Compared with the previous test",
                items=tuple(_change_line(change, language) for change in report.changes),
            )
        )
    return sections


def _suggestion(report: WeeklyReport, name: str, language: UiLanguage) -> str:
    ka = language is UiLanguage.KA
    if report.weak_topics:
        top = report.weak_topics[0]
        topic = topic_name(top.subject, top.topic, language)
        subject = subject_name(top.subject, language)
        if ka:
            return (
                f"სთხოვეთ, ამ კვირაში ერთი დავალება აგიხსნათ თემიდან „{topic}“ ({subject}). "
                "საგნის ცოდნა არ გჭირდებათ: როცა მოსწავლე ხმამაღლა ხსნის, თავადაც ხედავს, "
                "რა არის ჯერ გაუგებარი."
            )
        return (
            f"This week, ask {name} to explain one task to you on this topic: {topic} ({subject}). "
            "You do not need to know the subject. Explaining out loud helps a student notice "
            "what is still unclear."
        )
    if ka:
        return (
            "ჰკითხეთ, რომელი საგნით ურჩევნია ამ კვირის დაწყება. "
            "ერთი სავარჯიშო ტესტიც საკმარისია, რომ გამოჩნდეს, რომელ თემებს სჭირდება მეტი დრო."
        )
    return (
        f"Ask {name} which subject would be a good start this week. "
        "One practice test is enough to show which topics need more time."
    )


def report_content(report: WeeklyReport, language: UiLanguage) -> ReportContent:
    """The whole report as plain text parts, in the parent's language."""
    ka = language is UiLanguage.KA
    name = safe_name(report.student_name, language)
    period = _period(report.first_day, report.last_day, language)
    sections = _week_sections(report, name, language)
    if report.weak_topics:
        sections.append(
            ReportSection(
                title="სად დაიკარგა ყველაზე მეტი ქულა" if ka else "Where the most points were lost",
                paragraphs=(
                    "ეს თემები ბოლო ტესტებიდანაა, მათ შორის წინა კვირების ტესტებიდან."
                    if ka
                    else "These topics come from the latest tests, including tests from "
                    "earlier weeks.",
                ),
                items=tuple(
                    f"{topic_name(loss.subject, loss.topic, language)} "
                    f"({subject_name(loss.subject, language)}): "
                    + (
                        f"{loss.points:g} ქულიდან დაიკარგა {loss.lost:g}"
                        if ka
                        else f"{loss.lost:g} of {loss.points:g} points lost"
                    )
                    for loss in report.weak_topics
                ),
            )
        )
    sections.append(
        ReportSection(
            title="როგორ შეგიძლიათ დაეხმაროთ" if ka else "How you can help",
            paragraphs=(_suggestion(report, name, language),),
        )
    )
    heading = f"კვირის ანგარიში სწავლაზე: {name}" if ka else f"Weekly study report: {name}"
    return ReportContent(
        subject=f"{heading}, {period}",
        heading=heading,
        period=period,
        sections=tuple(sections),
    )


# ---- Rendering ----------------------------------------------------------------------------------

_P = f"margin:0 0 12px;font-size:16px;line-height:1.6;color:{_TEXT};"


def _paragraph(text: str) -> str:
    return f'<p style="{_P}">{html.escape(text)}</p>'


def _list(items: tuple[str, ...]) -> str:
    rows = "".join(
        f'<li style="margin:0 0 8px;font-size:16px;line-height:1.6;color:{_TEXT};">'
        f"{html.escape(item)}</li>"
        for item in items
    )
    return f'<ul style="margin:0 0 12px;padding:0 0 0 22px;">{rows}</ul>'


def _link(url: str, label: str) -> str:
    return (
        f'<a href="{html.escape(url, quote=True)}" target="_blank" '
        f'style="color:{_BRAND};text-decoration:underline;">{html.escape(label)}</a>'
    )


def _page(*, language: UiLanguage, subject: str, heading: str, body: str, footer: str) -> str:
    e = html.escape
    return f"""<!DOCTYPE html>
<html lang="{language.value}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<title>{e(subject)}</title>
</head>
<body style="margin:0;padding:0;background:{_PAGE};">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" \
style="background:{_PAGE};">
<tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" \
style="max-width:560px;background:#ffffff;border:1px solid {_BORDER};border-radius:12px;\
overflow:hidden;font-family:{_FONT};">
<tr><td style="background:{_BRAND};padding:16px 24px;color:#ffffff;font-size:18px;\
font-weight:600;font-family:{_FONT};">{e(APP_NAME)}</td></tr>
<tr><td style="padding:24px 24px 12px;font-family:{_FONT};">
<h1 style="margin:0 0 12px;font-size:22px;line-height:1.35;color:{_TEXT};font-weight:700;\
font-family:{_FONT};">{e(heading)}</h1>
{body}
</td></tr>
<tr><td style="padding:16px 24px 24px;border-top:1px solid {_BORDER};font-size:16px;\
line-height:1.6;color:{_MUTED};font-family:{_FONT};">{footer}</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
"""


def report_email(content: ReportContent, *, language: UiLanguage, stop_url: str) -> ParentEmail:
    if language is UiLanguage.KA:
        about = (
            f"{APP_NAME} არის აპლიკაცია, სადაც მოსწავლეები ეროვნული გამოცდებისთვის ემზადებიან. "
            "ამ წერილს კვირაში ერთხელ იღებთ, რადგან თანხმობა მოგვეცით."
        )
        stop = "აღარ მსურს ამ წერილების მიღება"
    else:
        about = (
            f"{APP_NAME} is an app where students prepare for the Georgian national exams. "
            "You get this email once a week because you agreed to it."
        )
        stop = "Stop these emails"
    title = (
        f"margin:24px 0 8px;font-size:18px;line-height:1.4;color:{_TEXT};font-weight:700;"
        f"font-family:{_FONT};"
    )
    blocks = [_paragraph(content.period)]
    text = [content.heading, content.period, ""]
    for section in content.sections:
        blocks.append(f'<h2 style="{title}">{html.escape(section.title)}</h2>')
        blocks.extend(_paragraph(paragraph) for paragraph in section.paragraphs)
        if section.items:
            blocks.append(_list(section.items))
        text += [section.title, *section.paragraphs]
        text += [f"- {item}" for item in section.items]
        text.append("")
    text += ["--", about, f"{stop}:", stop_url, ""]
    return ParentEmail(
        subject=content.subject,
        text_body="\n".join(text),
        html_body=_page(
            language=language,
            subject=content.subject,
            heading=content.heading,
            body="\n".join(blocks),
            footer=f"{html.escape(about)}<br>{_link(stop_url, stop)}",
        ),
    )


def invitation_email(
    *, language: UiLanguage, student_name: str, confirm_url: str, stop_url: str
) -> ParentEmail:
    name = safe_name(student_name, language)
    if language is UiLanguage.KA:
        subject = f"{name} გთავაზობთ სწავლის ყოველკვირეულ ანგარიშს"
        heading = "სწავლის ყოველკვირეული ანგარიში"
        greeting = "გამარჯობა,"
        intro = (
            f"{name} ეროვნული გამოცდებისთვის სასწავლო აპლიკაცია {APP_NAME}-ში ემზადება და "
            "გთავაზობთ, მიიღოთ მოკლე ანგარიში სწავლის შესახებ."
        )
        offer = "თუ დათანხმდებით, კვირაში ერთ წერილს მიიღებთ, კვირადღის საღამოს. მასში ნახავთ:"
        items = (
            "რომელი ტესტები დასრულდა",
            "შედეგებს საგნების მიხედვით",
            "თემებს, რომლებშიც ყველაზე მეტი ქულა დაიკარგა",
        )
        yes, no = "დიახ, მსურს ანგარიშის მიღება", "არა, ნუ მომწერთ"
        later = (
            "თანხმობის შემდეგაც შეგიძლიათ წერილები ნებისმიერ დროს შეწყვიტოთ: "
            "ამის ბმული ყოველ წერილში იქნება."
        )
        footer = (
            "თქვენი მისამართი მოსწავლემ მიუთითა. თქვენი თანხმობის გარეშე ანგარიშებს "
            "არ გამოგიგზავნით."
        )
    else:
        subject = f"{name} is offering you a weekly study report"
        heading = "A weekly study report"
        greeting = "Hello,"
        intro = (
            f"{name} is preparing for the Georgian national exams with {APP_NAME}, a study app, "
            "and would like you to get a short report about it."
        )
        offer = "If you agree, you will get one email a week, on Sunday evening. It shows:"
        items = (
            "which tests were finished",
            "the results by subject",
            "the topics where the most points were lost",
        )
        yes, no = "Yes, send me the report", "No, do not write to me"
        later = (
            "You can still stop the emails at any time after you agree: "
            "every email has a link for that."
        )
        footer = (
            "The student entered your address. We will not send you any reports unless you agree."
        )
    button = (
        '<table role="presentation" cellpadding="0" cellspacing="0" border="0" '
        'style="margin:20px 0 16px;"><tr>'
        f'<td style="border-radius:8px;background:{_BRAND};">'
        f'<a href="{html.escape(confirm_url, quote=True)}" target="_blank" '
        'style="display:inline-block;padding:13px 24px;font-size:16px;font-weight:600;'
        f'color:#ffffff;text-decoration:none;font-family:{_FONT};">{html.escape(yes)}</a>'
        "</td></tr></table>"
    )
    body = "\n".join(
        [
            _paragraph(greeting),
            _paragraph(intro),
            _paragraph(offer),
            _list(items),
            button,
            f'<p style="{_P}">{_link(stop_url, no)}</p>',
            _paragraph(later),
        ]
    )
    text = "\n".join(
        [
            heading,
            "",
            greeting,
            "",
            intro,
            "",
            offer,
            *(f"- {item}" for item in items),
            "",
            f"{yes}:",
            confirm_url,
            "",
            f"{no}:",
            stop_url,
            "",
            later,
            "",
            "--",
            footer,
            "",
        ]
    )
    return ParentEmail(
        subject=subject,
        text_body=text,
        html_body=_page(
            language=language,
            subject=subject,
            heading=heading,
            body=body,
            footer=html.escape(footer),
        ),
    )
