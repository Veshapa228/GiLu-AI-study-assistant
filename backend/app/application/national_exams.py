"""Georgian national exams (ერთიანი ეროვნული გამოცდები): the tests of the last two years.

The tests and answer keys belong to the National Assessment and Examinations Center (NAEC) and
must not be republished without its permission. Students read a test on naec.ge itself (the page
shows naec.ge's own file) and fill in GiLu's answer sheet; the server reads the test and its
marking scheme only to build that sheet and to grade, and never sends them to students. A
"similar test" is new practice material the AI writes in the same style.

Lists copied from naec.ge, "ტესტები" (posts 3639 for 2026 and 3407 for 2025).
"""

from __future__ import annotations

import io
import json
import logging
import math
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any
from urllib.parse import quote

import httpx
from pypdf import PdfReader
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.ai.chat import ChatClient, ChatImage, ChatMessage
from app.ai.national_prompts import (
    build_generate_prompt,
    build_grade_prompt,
    build_sheet_prompt,
    build_topics_prompt,
)
from app.application.usage_quotas import UsageQuotaService
from app.config.settings import Settings
from app.data.models.study import NationalExamAttempt, NationalExamPaper
from app.data.models.usage import LlmUsage
from app.domain.attachments import clean_attachment_name, detect_attachment
from app.domain.exam_topics import TopicLoss, clean_topic, topic_keys, topic_losses
from app.domain.exceptions import (
    DomainError,
    NotFoundError,
    ServiceUnavailableError,
    ValidationError,
)

logger = logging.getLogger(__name__)

NAEC_ORIGIN = "https://naec.ge"
_FILES = f"{NAEC_ORIGIN}/uploads/postData/"
# The official pages that list each year's tests.
SOURCE_PAGES = {
    2026: f"{NAEC_ORIGIN}/#/ge/post/3639",
    2025: f"{NAEC_ORIGIN}/#/ge/post/3407",
}
DOWNLOAD_TIMEOUT_SECONDS = 60.0

# Subjects in the order the page shows them.
SUBJECTS = (
    "georgian",
    "english",
    "german",
    "french",
    "russian",
    "math",
    "history",
    "geography",
    "biology",
    "chemistry",
    "physics",
    "literature",
    "civics",
    "art",
    "skills",
    "ossetian",
)


@dataclass(frozen=True, slots=True)
class PastExam:
    """One test paper. ``variant`` is "1"-"4", "extra" (additional session), "main", or the
    language of a general skills test ("az", "hy")."""

    year: int
    subject: str
    variant: str
    test: str
    key: str | None = None
    audio: str | None = None

    @property
    def id(self) -> str:
        return f"{self.year}-{self.subject}-{self.variant}"


def file_url(path: str) -> str:
    return _FILES + quote(path)


_T26 = "2026/აბიტურიენტები - გამოყენებული ტესტები/"
_K26 = "2026/აბიტურიენტები - შეფასების სქემები/"
_F26 = _T26 + "უცხოური ენა - გამოყენებული ტესტები/"
_X26 = _T26 + "დამატებითი სესიები/"
_T25 = "20-25/აბიტურიენტები - გამოყენებული ტესტები 2025/"
_F25 = _T25 + "უცხოური ენა/"

PAST_EXAMS: tuple[PastExam, ...] = (
    # ---- 2026 ----
    PastExam(2026, "georgian", "1", _T26 + "I ვარიანტი.pdf", _K26 + "ქართული/ვარიანტი 1.pdf"),
    PastExam(
        2026,
        "georgian",
        "2",
        _T26 + "II ვარიანტი - ქართული ენა და ლიტერატურა.pdf",
        _K26 + "ქართული/ვარიანტი 2.pdf",
    ),
    PastExam(2026, "georgian", "3", _T26 + "III ვარიანტი.pdf", _K26 + "ქართული/ვარიანტი 3.pdf"),
    PastExam(2026, "georgian", "4", _T26 + "IV ვარიანტი.pdf", _K26 + "ქართული/ვარიანტი 4.pdf"),
    PastExam(
        2026,
        "georgian",
        "extra",
        _X26 + "ქართული ენა და ლიტერატურა - დამატებითი სესია.pdf",
        _K26 + "ქართული/ვარიანტი 5.pdf",
    ),
    PastExam(
        2026,
        "english",
        "1",
        _F26 + "ინგლისური - პირველი ვარიანტი.pdf",
        _K26 + "უცხოური ენები/ინგლისური ენა (ვარიანტი I) შეფასების სქემა.pdf",
        _F26 + "ENG - V1.mp3",
    ),
    PastExam(
        2026,
        "english",
        "2",
        _F26 + "ინგლისური - მეორე ვარიანტი.pdf",
        _K26 + "უცხოური ენები/ინგლისურის ენა (ვარიანტი II) შეფასების სქემა.pdf",
        _F26 + "ENG- V2.mp3",
    ),
    PastExam(
        2026,
        "english",
        "3",
        _F26 + "ინგლისური - მესამე ვარიანტი.pdf",
        _K26 + "უცხოური ენები/ინგლისური ენა (ვარიანტი III) შეფასების სქემა.pdf",
        _F26 + "ENG - V3.mp3",
    ),
    PastExam(
        2026,
        "english",
        "4",
        _F26 + "ინგლისური - მეოთხე ვარიანტი.pdf",
        _K26 + "უცხოური ენები/ინგლისური ენა (ვარიანტი IV) შეფასების სქემა.pdf",
        _F26 + "ENG -V4.mp3",
    ),
    PastExam(
        2026,
        "english",
        "extra",
        _X26 + "ENG ABIT 2026 - დამატებითი.pdf",
        _K26 + "უცხოური ენები/ინგლისური ენა (ვარიანტი V) შეფასების სქემა.pdf",
        _X26 + "ENG ABIT 2026 - დამატებითი.mp3",
    ),
    PastExam(
        2026,
        "german",
        "main",
        _F26 + "გერმანული.pdf",
        _K26 + "უცხოური ენები/გერმანული ენა - შეფასების სქემა.pdf",
        _F26 + "GER ABIT 2026 .mp3",
    ),
    PastExam(
        2026,
        "french",
        "main",
        _F26 + "ფრანგული.pdf",
        _K26 + "უცხოური ენები/ფრანგული ენა შეფასების სქემა.pdf",
        _F26 + "FRA ABIT 2026.mp3",
    ),
    PastExam(
        2026,
        "russian",
        "main",
        _F26 + "რუსული.pdf",
        _K26 + "უცხოური ენები/რუსული ენა-შეფასების სქემა.pdf",
        _F26 + "RUS ABIT 2026.mp3",
    ),
    PastExam(
        2026,
        "math",
        "1",
        _T26 + "მათემატიკა/Version_1_2026.pdf",
        _K26 + "მათემატიკა/I ვარიანტი_შეფასების სქემა_2026.pdf",
    ),
    PastExam(
        2026,
        "math",
        "2",
        _T26 + "მათემატიკა/Version_2_2026.pdf",
        _K26 + "მათემატიკა/II ვარიანტი_შეფასების სქემა_2026.pdf",
    ),
    PastExam(
        2026,
        "history",
        "1",
        _T26 + "ისტორია/1 ვარიანტი.pdf",
        _K26 + "ისტორია/ისტორიის (ვარიანტი I) შეფასების  სქემა.pdf",
    ),
    PastExam(
        2026,
        "history",
        "2",
        _T26 + "ისტორია/2 ვარიანტი.pdf",
        _K26 + "ისტორია/ისტორიის (ვარიანტი II) შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "history",
        "3",
        _T26 + "ისტორია/3 ვარიანტი.pdf",
        _K26 + "ისტორია/ისტორიის (ვარიანტი III) შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "history",
        "extra",
        _X26 + "ისტორია - დამატებითი სესია.pdf",
        _K26 + "ისტორია/ისტორიის (ვარიანტი IV) შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "geography",
        "main",
        _T26 + "გეოგრაფია/ტესტი გეოგრაფიაში.pdf",
        _K26 + "გეოგრაფია/გეოგრაფიის შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "biology",
        "main",
        _T26 + "ბიოლოგია/ბიოლოგიის გამოცდაზე გამოყენებული ტესტი.pdf",
        _K26 + "ბიოლოგია/ბიოლოგიის ტესტის შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "chemistry",
        "main",
        _T26 + "ქიმია/Qimia_Abiturientebi.pdf",
        _K26 + "ქიმია/ქიმიის ტესტის შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "physics",
        "main",
        _T26 + "ფიზიკა/ფიზიკაა.pdf",
        _K26 + "ფიზიკა/ფიზიკის  ტესტის შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "literature",
        "main",
        _T26 + "ლიტერატურა/ტესტი ლიტერატურაში.pdf",
        _K26 + "ლიტერატურა/ლიტერატურის ტესტის შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "civics",
        "main",
        _T26 + "სამოქალაქო განათლება/CE_ABIT_2026.pdf",
        _K26 + "სამოქალაქო/სამოქალაქო განათლების შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "art",
        "main",
        _T26 + "ხელოვნება/სახვითი და გამოყენებითი ხელოვნება.pdf",
        _K26 + "ხელოვნება/სახვითი და გამოყენებითი ხელოვნების ტესტის შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "skills",
        "az",
        _T26 + "ზოგადი უნარები/2026-ზ.უნარები-აზერბაიჯ_მთლიანი (5).pdf",
        _K26 + "ზოგადი უნარები/ზოგადი უნარები (აზერბაიჯანულ ენაზე)  შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "skills",
        "hy",
        _T26 + "ზოგადი უნარები/2026-ზ.უნარები-სომხ_მთლიანი (2).pdf",
        _K26 + "ზოგადი უნარები/ზოგადი უნარები (სომხურ ენაზე) შეფასების სქემა.pdf",
    ),
    PastExam(
        2026,
        "ossetian",
        "main",
        _T26 + "ოსური ენის ტესტი - 2026.pdf",
        _K26 + "ოსური/ოსური ენის შეფასების სქემა.pdf",
    ),
    # ---- 2025 ----
    PastExam(
        2025,
        "georgian",
        "1",
        _T25 + "ვარიანტი 1.pdf",
        _T25 + "ქართული ენა და ლიტერატურა - შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "georgian",
        "2",
        _T25 + "ვარიანტი 2.pdf",
        _T25 + "ქართული ენა და ლიტერატურა - შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "georgian",
        "3",
        _T25 + "ვარიანტი 3.pdf",
        _T25 + "ქართული ენა და ლიტერატურა - შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "georgian",
        "4",
        _T25 + "ვარიანტი 4.pdf",
        _T25 + "ქართული ენა და ლიტერატურა - შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "georgian",
        "extra",
        _T25 + "ქართული ენა და ლიტერატურა - დამატებითი სესია.pdf",
        _T25 + "ქართული ენა და ლიტერატურა - შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "english",
        "1",
        _F25 + "ინგლისური ენა - ვარიანტი 1.pdf",
        _F25 + "ENG ABIT 2025 პასუხები.pdf",
        _F25 + "ENG ABIT 2025 V1.mp3",
    ),
    PastExam(
        2025,
        "english",
        "2",
        _F25 + "ინგლისური ენა - ვარიანტი 2.pdf",
        _F25 + "ENG ABIT 2025 პასუხები.pdf",
        _F25 + "ENG ABIT 2025 V2.mp3",
    ),
    PastExam(
        2025,
        "english",
        "3",
        _F25 + "ინგლისური ენა - ვარიანტი 3.pdf",
        _F25 + "ENG ABIT 2025 პასუხები.pdf",
        _F25 + "ENG ABIT 2025 V3.mp3",
    ),
    PastExam(
        2025,
        "english",
        "4",
        _F25 + "ინგლისური ენა - ვარიანტი 4.pdf",
        _F25 + "ENG ABIT 2025 პასუხები.pdf",
        _F25 + "ENG ABIT 2025 V4.mp3",
    ),
    PastExam(
        2025,
        "english",
        "extra",
        _F25 + "ინგლისური - დამატებითი სესია.pdf",
        _F25 + "ENG ABIT 2025 პასუხები.pdf",
        _F25 + "ENG ABIT 2025  დამატებითი სესია.mp3",
    ),
    PastExam(
        2025,
        "german",
        "main",
        _F25 + "გერმანული ენა.pdf",
        _F25 + "GER ABIT 2025  პასუხები.pdf",
        _F25 + "GER ABIT 2025.mp3",
    ),
    PastExam(
        2025,
        "french",
        "main",
        _F25 + "ფრანგული ენა.pdf",
        _F25 + "FRE Abit პასუხები.pdf",
        _F25 + "FRA ABIT 2025.mp3",
    ),
    PastExam(
        2025,
        "russian",
        "main",
        _F25 + "რუსული ენა.pdf",
        _F25 + "RUS ABIT პასუხები, 2025.pdf",
        _F25 + "RUS ABIT 2025.mp3",
    ),
    PastExam(
        2025,
        "math",
        "1",
        _T25 + "მათემატიკა/Version_1_2025.pdf",
        _T25 + "მათემატიკა/I ვარიანტი_შეფასების სქემა_2025.pdf",
    ),
    PastExam(
        2025,
        "math",
        "2",
        _T25 + "მათემატიკა/Version_2_2025.pdf",
        _T25 + "მათემატიკა/II ვარიანტი_შეფასების სქემა_2025.pdf",
    ),
    PastExam(
        2025,
        "math",
        "extra",
        _T25 + "მათემატიკა/მათემატიკა - დამატებითი სესია.pdf",
        _T25 + "მათემატიკა/დამატებითი სესია_შეფასების სქემა_2025 (1).pdf",
    ),
    PastExam(
        2025,
        "history",
        "1",
        _T25 + "ისტორია/ისტორია - I ვარიანტი.pdf",
        _T25 + "ისტორია/1-შეფასების სქემა -ისტორია.pdf",
    ),
    PastExam(
        2025,
        "history",
        "2",
        _T25 + "ისტორია/ისტორია - II ვარიანტი.pdf",
        _T25 + "ისტორია/2-შეფასების სქემა -ისტორია.pdf",
    ),
    PastExam(
        2025,
        "history",
        "3",
        _T25 + "ისტორია/ისტორია - III ვარიანტი.pdf",
        _T25 + "ისტორია/3-შეფასების სქემა -ისტორია.pdf",
    ),
    PastExam(
        2025,
        "history",
        "extra",
        _T25 + "ისტორია/ისტორია - დამატებითი სესია.pdf",
        _T25 + "ისტორია/დამატებითი ვარიანტი -ისტორია.pdf",
    ),
    PastExam(
        2025,
        "geography",
        "main",
        _T25 + "გეოგრაფია/გეოგრაფია - აბიტურიენტები.pdf",
        _T25 + "გეოგრაფია/გეოგრაფია - სწორი პასუხები.pdf",
    ),
    PastExam(
        2025,
        "biology",
        "main",
        _T25 + "ბიოლოგია/ტესტი ბიოლოგიაში.pdf",
        _T25 + "ბიოლოგია/ბიოლოგია - შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "chemistry",
        "main",
        _T25 + "ქიმია/ქიმია.pdf",
        _T25 + "ქიმია/ქიმია_შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "physics",
        "main",
        _T25 + "ფიზიკა/ფიზიკა.pdf",
        _T25 + "ფიზიკა/ფიზიკა - შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "literature",
        "main",
        _T25 + "ლიტერატურა/ლიტერატურა საგამოცდო ტესტი 2025.pdf",
        _T25 + "ლიტერატურა/ლიტერატურა -  შეფასების სქემა.pdf",
    ),
    PastExam(
        2025,
        "civics",
        "main",
        _T25 + "სამოქალაქო განათლება/სამოქალაქო განათლების ტესტი_2025.pdf",
        _T25 + "სამოქალაქო განათლება/შეფასების სქემა_სამოქალაქო განათლება.pdf",
    ),
    PastExam(
        2025,
        "art",
        "main",
        _T25 + "სახვითი და გამოყენებითი ხელოვნება/სახვითი და გამოყენებითი ხელოვნება.pdf",
        _T25 + "სახვითი და გამოყენებითი ხელოვნება/შეფასების-სქემა-ხელოვნება.pdf",
    ),
    PastExam(
        2025,
        "skills",
        "az",
        _T25 + "ზოგადი უნარები/ზოგადი უნარების ტესტი  2025 აზერბაიჯანულად.pdf",
        _T25 + "ზოგადი უნარები/ზოგადი უნარები აზერბაიჯანულად-2025-შეფასების სქემა (2).pdf",
    ),
    PastExam(
        2025,
        "skills",
        "hy",
        _T25 + "ზოგადი უნარები/ზოგადი უნარების ტესტი  2025 სომხურად.pdf",
        _T25 + "ზოგადი უნარები/ზოგადი უნარები სომხურად-2025-შეფასების სქემა (2).pdf",
    ),
    PastExam(
        2025,
        "ossetian",
        "main",
        _T25 + "ოსური ენის ტესტი.pdf",
        _T25 + "ოსური ენის ტესტის შეფასების სქემა.pdf",
    ),
)

_BY_ID = {exam.id: exam for exam in PAST_EXAMS}


def find_past_exam(exam_id: str) -> PastExam:
    exam = _BY_ID.get(exam_id)
    if exam is None:
        raise NotFoundError("Past exam not found.")
    return exam


def _download(url: str, *, max_bytes: int) -> bytes:
    """Fetch a file from naec.ge only (redirects elsewhere are refused), up to ``max_bytes``."""
    try:
        with (
            httpx.Client(timeout=DOWNLOAD_TIMEOUT_SECONDS, follow_redirects=False) as client,
            client.stream("GET", url) as response,
        ):
            if response.status_code != 200:
                raise ValidationError(
                    "naec.ge did not send the test. Try again later.",
                    details={"reason": "naec_unavailable"},
                )
            chunks: list[bytes] = []
            size = 0
            for chunk in response.iter_bytes():
                size += len(chunk)
                if size > max_bytes:
                    raise ValidationError(
                        "The test is too large to load.", details={"reason": "naec_too_large"}
                    )
                chunks.append(chunk)
            return b"".join(chunks)
    except httpx.HTTPError as exc:
        raise ValidationError(
            "naec.ge did not send the test. Try again later.",
            details={"reason": "naec_unavailable"},
        ) from exc


# ---- Taking tests -----------------------------------------------------------------------------

LETTERS = ("ა", "ბ", "გ", "დ", "ე", "ვ")
KINDS = ("official", "generated")
OPERATION = "exam"
PDF_MAX_PAGES = 120
QUESTIONS_MAX = 120
NUMBER_MAX = 12
OPEN_ANSWER_MAX = 6000
# Photos of handwritten work for written tasks.
PHOTOS_PER_TASK = 3
PHOTOS_PER_TEST = 15
# Weak topics come from this many of the latest graded tests of each subject.
WEAK_TOPIC_TESTS = 5
# A similar test is shorter than the real one, so it fits in one sitting and one AI answer.
GENERATED_TASKS = 15
GENERATED_OPEN_MAX = 5


def _pdf_text(data: bytes) -> str:
    try:
        reader = PdfReader(io.BytesIO(data))
        pages = reader.pages[:PDF_MAX_PAGES]
        return "\n".join((page.extract_text() or "").strip() for page in pages).strip()
    except Exception as exc:
        raise ValidationError(
            "This test could not be read.", details={"reason": "naec_unreadable"}
        ) from exc


def _parse_json(raw: str) -> Any:
    """The first JSON value in an AI answer (it may be wrapped in a code fence or prose)."""
    starts = [i for i in (raw.find("{"), raw.find("[")) if i >= 0]
    if not starts:
        raise ValueError("no JSON")
    value, _end = json.JSONDecoder().raw_decode(raw, min(starts))
    return value


def _int(value: Any, *, low: int, high: int) -> int | None:
    try:
        number = round(float(value))
    except (TypeError, ValueError):
        return None
    return number if low <= number <= high else None


def _clean_number(value: Any) -> str:
    return " ".join(str(value).split())[:NUMBER_MAX]


def validate_sheet(data: Any, subject: str) -> dict[str, Any]:
    """Keep the well-formed tasks of an AI answer sheet. Raises if none are left."""
    if not isinstance(data, dict) or not isinstance(data.get("questions"), list):
        raise ValueError("not a sheet")
    questions: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in data["questions"][:QUESTIONS_MAX]:
        if not isinstance(item, dict):
            continue
        number = _clean_number(item.get("number", ""))
        points = _int(item.get("points"), low=1, high=40)
        if not number or number in seen or points is None:
            continue
        seen.add(number)
        question: dict[str, Any] = {"number": number, "points": points, "kind": "open"}
        if topic := clean_topic(subject, item.get("topic")):
            question["topic"] = topic
        options = item.get("options")
        answer = str(item.get("answer", "")).strip()
        if item.get("kind") == "choice" and isinstance(options, list):
            labels = [str(option).strip()[:4] for option in options if str(option).strip()]
            labels = list(dict.fromkeys(labels))
            # A choice task whose key is unclear is graded like a written one, from the scheme.
            if 2 <= len(labels) <= 6 and answer in labels:
                question.update(kind="choice", options=labels, answer=answer)
        questions.append(question)
    if not questions:
        raise ValueError("empty sheet")
    duration = _int(data.get("duration_minutes"), low=10, high=300)
    return {"duration_minutes": duration, "questions": questions}


def validate_generated(data: Any, subject: str) -> list[dict[str, Any]]:
    """Keep the well-formed tasks of a generated test, numbered from 1."""
    items = data.get("questions") if isinstance(data, dict) else data
    if not isinstance(items, list):
        raise ValueError("not a test")
    questions: list[dict[str, Any]] = []
    for item in items[: GENERATED_TASKS + GENERATED_OPEN_MAX]:
        if not isinstance(item, dict):
            continue
        text = str(item.get("text", "")).strip()[:3000]
        if not text:
            continue
        number = str(len(questions) + 1)
        if item.get("kind") == "choice":
            options = item.get("options")
            answer = _int(item.get("answer"), low=0, high=3)
            if not isinstance(options, list) or len(options) != 4 or answer is None:
                continue
            texts = [str(option).strip()[:600] for option in options]
            if not all(texts):
                continue
            questions.append(
                {
                    "number": number,
                    "points": 1,
                    "kind": "choice",
                    "text": text,
                    "choices": texts,
                    "options": list(LETTERS[:4]),
                    "answer": LETTERS[answer],
                    "explanation": str(item.get("explanation", "")).strip()[:1000],
                }
            )
        else:
            points = _int(item.get("points"), low=1, high=10) or 2
            questions.append(
                {
                    "number": number,
                    "points": points,
                    "kind": "open",
                    "text": text,
                    "rubric": str(item.get("rubric", "")).strip()[:2000],
                }
            )
        if topic := clean_topic(subject, item.get("topic")):
            questions[-1]["topic"] = topic
    if not questions:
        raise ValueError("empty test")
    return questions


def generated_mix(sheet: dict[str, Any]) -> tuple[int, int]:
    """How many choice and written tasks a similar test has, in the real test's proportions."""
    choices = sum(1 for q in sheet["questions"] if q["kind"] == "choice")
    opens = len(sheet["questions"]) - choices
    if choices == 0:
        return 0, GENERATED_OPEN_MAX
    open_count = min(GENERATED_OPEN_MAX, round(GENERATED_TASKS * opens / (choices + opens)))
    if opens and not open_count:
        open_count = 1
    return GENERATED_TASKS - open_count, open_count


# Fields a student may see while taking a test (the key and rubric stay on the server).
_PUBLIC_FIELDS = ("number", "points", "kind", "options", "text", "choices")


def public_questions(attempt: NationalExamAttempt) -> list[dict[str, Any]]:
    return [{k: q[k] for k in _PUBLIC_FIELDS if k in q} for q in attempt.questions]


@dataclass(frozen=True, slots=True)
class SubjectProgress:
    subject: str
    attempts: int
    best_percent: int
    last_percent: int
    last_exam_id: str


@dataclass(frozen=True, slots=True)
class NationalProgress:
    graded: int
    average_percent: int | None
    subjects: list[SubjectProgress]
    weak_topics: list[TopicLoss]
    recent: list[NationalExamAttempt]
    in_progress: list[NationalExamAttempt]


def focus_topic(attempt: NationalExamAttempt) -> str | None:
    """The topic of a practice test that is about one topic only."""
    topics = {q.get("topic") for q in attempt.questions}
    return topics.pop() if attempt.kind == "generated" and len(topics) == 1 else None


def percent(attempt: NationalExamAttempt) -> int:
    if attempt.score is None or not attempt.max_score:
        return 0
    return round(100 * attempt.score / attempt.max_score)


class NationalExamService:
    def __init__(self, session: Session, settings: Settings, chat: ChatClient) -> None:
        self._session = session
        self._settings = settings
        self._chat = chat
        self._quotas = UsageQuotaService(session, settings)

    # -- AI -------------------------------------------------------------------------------------

    def _ask(
        self,
        user_id: uuid.UUID,
        prompt: str,
        *,
        max_tokens: int,
        images: tuple[ChatImage, ...] = (),
    ) -> Any:
        self._quotas.ensure_chat_quota(user_id)
        try:
            text, usage = self._chat.complete(
                [
                    ChatMessage(role="system", content=prompt),
                    ChatMessage(role="user", content="Answer now with JSON only.", images=images),
                ],
                max_completion_tokens=max_tokens,
            )
        except ServiceUnavailableError:
            raise
        except Exception as exc:
            logger.exception("National exam AI call failed")
            raise ServiceUnavailableError(
                "The study assistant is temporarily unavailable. Please try again later."
            ) from exc
        self._session.add(
            LlmUsage(
                user_id=user_id,
                operation=OPERATION,
                provider=usage.provider,
                model=usage.model,
                input_tokens=usage.input_tokens,
                output_tokens=usage.output_tokens,
            )
        )
        try:
            return _parse_json(text)
        except ValueError as exc:
            logger.warning("National exam AI answer was not JSON")
            raise ValidationError(
                "GiLu could not prepare this test. Try again.",
                details={"reason": "generation_failed"},
            ) from exc

    # -- Papers ---------------------------------------------------------------------------------

    def _paper(self, user_id: uuid.UUID, exam: PastExam) -> NationalExamPaper:
        """The test read from naec.ge, with its answer sheet; read once and kept."""
        paper = self._session.get(NationalExamPaper, exam.id)
        if paper is not None:
            self._add_topics(user_id, exam, paper)
            return paper
        max_bytes = self._settings.document_max_upload_bytes
        test_text = _pdf_text(_download(file_url(exam.test), max_bytes=max_bytes))
        key_text = _pdf_text(_download(file_url(exam.key), max_bytes=max_bytes)) if exam.key else ""
        if len(test_text) < 200:
            raise ValidationError(
                "This test could not be read.", details={"reason": "naec_unreadable"}
            )
        data = self._ask(
            user_id,
            build_sheet_prompt(test_text, key_text, exam.variant, topic_keys(exam.subject)),
            max_tokens=self._settings.study_max_completion_tokens,
        )
        try:
            sheet = validate_sheet(data, exam.subject)
        except ValueError as exc:
            raise ValidationError(
                "GiLu could not prepare this test. Try again.",
                details={"reason": "generation_failed"},
            ) from exc
        paper = NationalExamPaper(
            exam_id=exam.id, test_text=test_text, key_text=key_text, sheet=sheet
        )
        try:
            with self._session.begin_nested():
                self._session.add(paper)
        except IntegrityError:
            # Someone else read the same test at the same moment; use theirs.
            existing = self._session.get(NationalExamPaper, exam.id)
            if existing is None:  # pragma: no cover - the conflict means it exists
                raise
            return existing
        return paper

    def _add_topics(self, user_id: uuid.UUID, exam: PastExam, paper: NationalExamPaper) -> None:
        """Papers read before tasks had topics get them once. A failure only leaves them out."""
        questions = paper.sheet["questions"]
        if paper.sheet.get("topics_checked") or any("topic" in q for q in questions):
            return
        try:
            data = self._ask(
                user_id,
                build_topics_prompt(
                    numbers=[q["number"] for q in questions],
                    topics=topic_keys(exam.subject),
                    test_text=paper.test_text,
                ),
                max_tokens=self._settings.study_max_completion_tokens,
            )
        except DomainError:
            logger.warning("Could not add topics to national exam %s", exam.id)
            return
        found = data if isinstance(data, dict) else {}
        tagged = []
        for question in questions:
            topic = clean_topic(exam.subject, found.get(question["number"]))
            tagged.append({**question, "topic": topic} if topic else question)
        paper.sheet = {**paper.sheet, "questions": tagged, "topics_checked": True}

    # -- Attempts -------------------------------------------------------------------------------

    def start(
        self,
        user_id: uuid.UUID,
        exam_id: str,
        *,
        kind: str,
        subject_name: str,
        topic: str | None = None,
    ) -> NationalExamAttempt:
        if kind not in KINDS:
            raise ValidationError("Unknown test kind.", details={"field": "kind"})
        exam = find_past_exam(exam_id)
        if topic is not None and (
            kind != "generated" or topic == "listening" or clean_topic(exam.subject, topic) != topic
        ):
            raise ValidationError("Unknown topic.", details={"field": "topic"})
        if kind == "official":
            # Opening the same official test again carries on with the unfinished attempt (and
            # its saved answers) while its time lasts, instead of piling up copies.
            unfinished = self._unfinished_official(user_id, exam.id)
            if unfinished is not None:
                return unfinished
        paper = self._paper(user_id, exam)
        if kind == "official":
            questions = [dict(q) for q in paper.sheet["questions"]]
            time_limit = paper.sheet.get("duration_minutes")
        else:
            choices, opens = generated_mix(paper.sheet)
            data = self._ask(
                user_id,
                build_generate_prompt(
                    test_text=paper.test_text,
                    subject_name=subject_name,
                    choice_count=choices,
                    open_count=opens,
                    topics=[topic] if topic else topic_keys(exam.subject),
                ),
                max_tokens=self._settings.study_max_completion_tokens,
            )
            try:
                questions = validate_generated(data, exam.subject)
            except ValueError as exc:
                raise ValidationError(
                    "GiLu could not write a similar test. Try again.",
                    details={"reason": "generation_failed"},
                ) from exc
            if topic:
                questions = [{**q, "topic": topic} for q in questions]
            open_count = sum(1 for q in questions if q["kind"] == "open")
            time_limit = (len(questions) - open_count) * 2 + open_count * 8
        attempt = NationalExamAttempt(
            user_id=user_id,
            exam_id=exam.id,
            year=exam.year,
            subject=exam.subject,
            variant=exam.variant,
            kind=kind,
            status="in_progress",
            questions=questions,
            time_limit_minutes=time_limit,
            max_score=sum(int(q["points"]) for q in questions),
        )
        self._session.add(attempt)
        self._session.flush()
        return attempt

    def get(self, user_id: uuid.UUID, attempt_id: uuid.UUID) -> NationalExamAttempt:
        attempt = self._session.get(NationalExamAttempt, attempt_id)
        if attempt is None or attempt.user_id != user_id:
            raise NotFoundError("Test not found.")
        return attempt

    def _unfinished_official(self, user_id: uuid.UUID, exam_id: str) -> NationalExamAttempt | None:
        attempt = self._session.scalar(
            select(NationalExamAttempt)
            .where(
                NationalExamAttempt.user_id == user_id,
                NationalExamAttempt.exam_id == exam_id,
                NationalExamAttempt.kind == "official",
                NationalExamAttempt.status == "in_progress",
            )
            .order_by(NationalExamAttempt.created_at.desc())
            .limit(1)
        )
        if attempt is None:
            return None
        if attempt.time_limit_minutes:
            started = attempt.created_at
            if started.tzinfo is None:
                started = started.replace(tzinfo=UTC)
            if (datetime.now(UTC) - started).total_seconds() >= attempt.time_limit_minutes * 60:
                return None
        return attempt

    def list_attempts(self, user_id: uuid.UUID, *, limit: int = 50) -> list[NationalExamAttempt]:
        return list(
            self._session.scalars(
                select(NationalExamAttempt)
                .where(NationalExamAttempt.user_id == user_id)
                .order_by(NationalExamAttempt.created_at.desc())
                .limit(limit)
            )
        )

    def delete(self, user_id: uuid.UUID, attempt_id: uuid.UUID) -> list[str]:
        """Delete the attempt; returns the storage keys of its photos for the caller to remove."""
        attempt = self.get(user_id, attempt_id)
        keys = [str(photo["key"]) for photo in attempt.photos or []]
        self._session.delete(attempt)
        return keys

    # -- Photos of written answers --------------------------------------------------------------

    @staticmethod
    def _ensure_open(attempt: NationalExamAttempt) -> None:
        if attempt.status == "graded":
            raise ValidationError(
                "This test has already been graded.", details={"reason": "already_graded"}
            )

    def add_photo(
        self,
        user_id: uuid.UUID,
        attempt_id: uuid.UUID,
        *,
        number: str,
        name: str | None,
        data: bytes,
        save: Callable[[uuid.UUID, bytes], str],
    ) -> dict[str, Any]:
        """Keep a photo of handwritten work for a written task. ``save`` stores the bytes under
        the photo's id and returns the storage key."""
        attempt = self.get(user_id, attempt_id)
        self._ensure_open(attempt)
        question = next((q for q in attempt.questions if q["number"] == number), None)
        if question is None or question["kind"] != "open":
            raise ValidationError(
                "Photos can be added to written tasks only.",
                details={"field": "number", "reason": "photo_not_written"},
            )
        photos = list(attempt.photos or [])
        if (
            sum(1 for photo in photos if photo["number"] == number) >= PHOTOS_PER_TASK
            or len(photos) >= PHOTOS_PER_TEST
        ):
            raise ValidationError(
                f"Add up to {PHOTOS_PER_TASK} photos per task.",
                details={"field": "file", "reason": "too_many_answer_photos"},
            )
        kind = detect_attachment(clean_attachment_name(name), data)
        if not kind.is_image:
            raise ValidationError(
                "Only photos (PNG, JPEG, GIF or WebP) can be added.",
                details={"field": "file", "reason": "not_a_photo"},
            )
        photo_id = uuid.uuid4()
        photo = {
            "id": str(photo_id),
            "number": number,
            "key": save(photo_id, data),
            "content_type": kind.content_type,
        }
        attempt.photos = [*photos, photo]
        return photo

    def photo(
        self, user_id: uuid.UUID, attempt_id: uuid.UUID, photo_id: uuid.UUID
    ) -> dict[str, Any]:
        attempt = self.get(user_id, attempt_id)
        for photo in attempt.photos or []:
            if photo["id"] == str(photo_id):
                return photo
        raise NotFoundError("Photo not found.")

    def remove_photo(self, user_id: uuid.UUID, attempt_id: uuid.UUID, photo_id: uuid.UUID) -> str:
        """Forget a photo while the test is open; returns its storage key to delete."""
        attempt = self.get(user_id, attempt_id)
        self._ensure_open(attempt)
        photo = self.photo(user_id, attempt_id, photo_id)
        attempt.photos = [p for p in attempt.photos if p["id"] != photo["id"]]
        return str(photo["key"])

    def submit(
        self,
        user_id: uuid.UUID,
        attempt_id: uuid.UUID,
        answers: dict[str, str],
        *,
        feedback_language: str,
        read_file: Callable[[str], bytes] | None = None,
    ) -> NationalExamAttempt:
        attempt = self.get(user_id, attempt_id)
        self._ensure_open(attempt)
        numbers = {q["number"] for q in attempt.questions}
        given = {
            number: str(answer).strip()[:OPEN_ANSWER_MAX]
            for number, answer in answers.items()
            if number in numbers and str(answer).strip()
        }
        key: dict[str, str] = {}
        if attempt.kind == "official":
            paper = self._session.get(NationalExamPaper, attempt.exam_id)
            key = {q["number"]: q["answer"] for q in attempt.questions if q["kind"] == "choice"}
        else:
            paper = None
        results: dict[str, dict[str, Any]] = {}
        for question in attempt.questions:
            if question["kind"] != "choice":
                continue
            correct = key.get(question["number"]) or question.get("answer", "")
            right = given.get(question["number"], "") == correct
            results[question["number"]] = {
                "number": question["number"],
                "points": question["points"],
                "earned": question["points"] if right else 0,
                "correct_answer": correct,
                "feedback": question.get("explanation", ""),
            }
        written = [q for q in attempt.questions if q["kind"] == "open"]
        photos_by: dict[str, list[dict[str, Any]]] = {}
        for photo in attempt.photos or []:
            photos_by.setdefault(photo["number"], []).append(photo)
        answered = [q for q in written if given.get(q["number"]) or photos_by.get(q["number"])]
        # Each written answer: the typed text and the numbers of the photos sent with it.
        images: list[ChatImage] = []
        student: dict[str, dict[str, Any]] = {}
        for question in answered:
            number = question["number"]
            entry: dict[str, Any] = {"text": given.get(number, "")}
            shown: list[int] = []
            for photo in photos_by.get(number, []):
                if read_file is None:
                    break
                try:
                    data_bytes = read_file(str(photo["key"]))
                except FileNotFoundError:
                    continue
                images.append(ChatImage(content_type=str(photo["content_type"]), data=data_bytes))
                shown.append(len(images))
            if shown:
                entry["photos"] = shown
            student[number] = entry
        graded: dict[str, dict[str, Any]] = {}
        if answered:
            data = self._ask(
                user_id,
                build_grade_prompt(
                    questions=[
                        {k: q[k] for k in ("number", "points", "text", "rubric") if k in q}
                        for q in answered
                    ],
                    answers=student,
                    test_text=paper.test_text if paper else None,
                    key_text=paper.key_text if paper else None,
                    feedback_language=feedback_language,
                ),
                max_tokens=self._settings.study_max_completion_tokens,
                images=tuple(images),
            )
            for item in data if isinstance(data, list) else []:
                if isinstance(item, dict):
                    graded[_clean_number(item.get("number", ""))] = item
        for question in written:
            item = graded.get(question["number"], {})
            earned = (
                _int(item.get("earned"), low=0, high=question["points"])
                if given.get(question["number"]) or photos_by.get(question["number"])
                else 0
            )
            results[question["number"]] = {
                "number": question["number"],
                "points": question["points"],
                "earned": earned or 0,
                "feedback": str(item.get("feedback", "")).strip()[:1500],
            }
        ordered = [results[q["number"]] for q in attempt.questions]
        topics = self._topics(attempt)
        for result in ordered:
            if topic := topics.get(result["number"]):
                result["topic"] = topic
        attempt.answers = given
        attempt.results = ordered
        attempt.score = sum(int(r["earned"]) for r in ordered)
        attempt.status = "graded"
        attempt.submitted_at = datetime.now(UTC)
        return attempt

    def _topics(self, attempt: NationalExamAttempt) -> dict[str, str]:
        """The topic of each task; official tests taken before topics use the paper's."""
        topics = {q["number"]: q["topic"] for q in attempt.questions if "topic" in q}
        if not topics and attempt.kind == "official":
            paper = self._session.get(NationalExamPaper, attempt.exam_id)
            if paper is not None:
                topics = {q["number"]: q["topic"] for q in paper.sheet["questions"] if "topic" in q}
        return topics

    def results_with_topics(self, attempt: NationalExamAttempt) -> list[dict[str, Any]]:
        topics = self._topics(attempt)
        return [
            {**result, "topic": topics[result["number"]]} if result["number"] in topics else result
            for result in attempt.results or []
        ]

    def weak_topics(self, attempts: list[NationalExamAttempt]) -> list[TopicLoss]:
        """Where these graded tests lost points, the most first."""
        return topic_losses(
            (attempt.subject, result["topic"], result["points"], result["earned"])
            for attempt in attempts
            for result in self.results_with_topics(attempt)
            if "topic" in result
        )

    def progress(self, user_id: uuid.UUID) -> NationalProgress:
        attempts = self.list_attempts(user_id, limit=200)
        graded = [a for a in attempts if a.status == "graded"]
        by_subject: dict[str, list[NationalExamAttempt]] = {}
        for attempt in graded:
            by_subject.setdefault(attempt.subject, []).append(attempt)
        subjects = [
            SubjectProgress(
                subject=subject,
                attempts=len(items),
                best_percent=max(percent(a) for a in items),
                last_percent=percent(items[0]),
                last_exam_id=items[0].exam_id,
            )
            for subject, items in by_subject.items()
        ]
        average = (
            math.floor(sum(percent(a) for a in graded) / len(graded) + 0.5) if graded else None
        )
        return NationalProgress(
            graded=len(graded),
            average_percent=average,
            subjects=subjects,
            # Only the latest tests count, so a topic that has been learned drops off the list.
            weak_topics=self.weak_topics(
                [a for items in by_subject.values() for a in items[:WEAK_TOPIC_TESTS]]
            ),
            recent=graded[:5],
            in_progress=[a for a in attempts if a.status == "in_progress"][:3],
        )
