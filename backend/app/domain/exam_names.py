"""National exam subjects and tests in English and Georgian, for emails.

The web app has the same names under ``national.subject.*`` and ``national.variant*`` (a test
checks that they match).
"""

from __future__ import annotations

from app.domain.enums import UiLanguage

# subject key -> (English, Georgian)
SUBJECT_NAMES: dict[str, tuple[str, str]] = {
    "georgian": ("Georgian language and literature", "ქართული ენა და ლიტერატურა"),
    "english": ("English", "ინგლისური ენა"),
    "german": ("German", "გერმანული ენა"),
    "french": ("French", "ფრანგული ენა"),
    "russian": ("Russian", "რუსული ენა"),
    "math": ("Mathematics", "მათემატიკა"),
    "history": ("History", "ისტორია"),
    "geography": ("Geography", "გეოგრაფია"),
    "biology": ("Biology", "ბიოლოგია"),
    "chemistry": ("Chemistry", "ქიმია"),
    "physics": ("Physics", "ფიზიკა"),
    "literature": ("Literature", "ლიტერატურა"),
    "civics": ("Civic education", "სამოქალაქო განათლება"),
    "art": ("Fine and applied arts", "სახვითი და გამოყენებითი ხელოვნება"),
    "skills": ("General skills", "ზოგადი უნარები"),
    "ossetian": ("Ossetian", "ოსური ენა"),
}

VARIANT_NAMES: dict[str, tuple[str, str]] = {
    "extra": ("Extra session", "დამატებითი სესია"),
    "main": ("Main exam", "ძირითადი გამოცდა"),
    "az": ("In Azerbaijani", "აზერბაიჯანულ ენაზე"),
    "hy": ("In Armenian", "სომხურ ენაზე"),
}


def subject_name(subject: str, language: UiLanguage) -> str:
    return SUBJECT_NAMES[subject][language is UiLanguage.KA]


def exam_title(subject: str, year: int, variant: str, language: UiLanguage) -> str:
    """For example "Mathematics 2026, Test 1"."""
    georgian = language is UiLanguage.KA
    if variant.isdigit():
        name = f"ტესტი {variant}" if georgian else f"Test {variant}"
    else:
        name = VARIANT_NAMES[variant][georgian]
    return f"{subject_name(subject, language)} {year}, {name}"
