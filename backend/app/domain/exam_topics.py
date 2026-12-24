"""The topics of each national exam subject, used to show where a student loses points.

A fixed list per subject keeps topics comparable between tests: free text from the AI would call
the same thing "geometry", "triangles" and "plane figures". The web app has the same names under
``national.topic.*`` (a test checks that they match); emails use the names below.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Any

from app.domain.enums import UiLanguage

# subject -> topic key -> (English, Georgian)
TOPICS: dict[str, dict[str, tuple[str, str]]] = {
    "math": {
        "numbers": ("Numbers and percentages", "რიცხვები და პროცენტები"),
        "expressions": ("Algebraic expressions", "ალგებრული გამოსახულებები"),
        "equations": ("Equations and inequalities", "განტოლებები და უტოლობები"),
        "functions": ("Functions and graphs", "ფუნქციები და გრაფიკები"),
        "sequences": ("Sequences and progressions", "მიმდევრობები და პროგრესიები"),
        "trigonometry": ("Trigonometry", "ტრიგონომეტრია"),
        "plane_geometry": ("Plane geometry", "პლანიმეტრია"),
        "solid_geometry": ("Solid geometry", "სტერეომეტრია"),
        "coordinates": ("Coordinates and vectors", "კოორდინატები და ვექტორები"),
        "probability": ("Probability and statistics", "ალბათობა და სტატისტიკა"),
        "word_problems": ("Word problems", "ტექსტური ამოცანები"),
    },
    "georgian": {
        "editing": ("Correcting a text", "ტექსტის რედაქტირება"),
        "grammar": ("Grammar and spelling", "გრამატიკა და მართლწერა"),
        "reading": ("Reading comprehension", "წაკითხულის გააზრება"),
        "literature": ("Literary works", "ლიტერატურული ნაწარმოებები"),
        "text_analysis": ("Analysing a literary text", "მხატვრული ტექსტის ანალიზი"),
        "essay": ("Essay writing", "თხზულების წერა"),
    },
    "history": {
        "georgia": ("History of Georgia", "საქართველოს ისტორია"),
        "world": ("World history", "მსოფლიო ისტორია"),
        "sources": ("Working with sources", "ისტორიულ წყაროებზე მუშაობა"),
        "maps": ("Historical maps", "ისტორიული რუკები"),
        "chronology": ("Dates and order of events", "თარიღები და ქრონოლოგია"),
    },
    "geography": {
        "maps": ("Maps and coordinates", "რუკები და კოორდინატები"),
        "physical": ("Physical geography", "ფიზიკური გეოგრაფია"),
        "climate": ("Climate and environment", "კლიმატი და გარემო"),
        "population": ("Population and cities", "მოსახლეობა და ქალაქები"),
        "economy": ("Economic geography", "ეკონომიკური გეოგრაფია"),
        "georgia": ("Geography of Georgia", "საქართველოს გეოგრაფია"),
    },
    "biology": {
        "cells": ("Cells and biochemistry", "უჯრედი და ბიოქიმია"),
        "genetics": ("Genetics", "გენეტიკა"),
        "evolution": ("Evolution", "ევოლუცია"),
        "human": ("The human body", "ადამიანის ორგანიზმი"),
        "plants_animals": ("Plants, animals and microbes", "მცენარეები, ცხოველები და მიკრობები"),
        "ecology": ("Ecology", "ეკოლოგია"),
    },
    "chemistry": {
        "atoms": ("Atoms and bonds", "ატომი და ქიმიური ბმა"),
        "reactions": ("Chemical reactions", "ქიმიური რეაქციები"),
        "inorganic": ("Inorganic chemistry", "არაორგანული ქიმია"),
        "organic": ("Organic chemistry", "ორგანული ქიმია"),
        "solutions": ("Solutions", "ხსნარები"),
        "calculations": ("Chemistry calculations", "ქიმიური გამოთვლები"),
    },
    "physics": {
        "mechanics": ("Mechanics", "მექანიკა"),
        "thermodynamics": ("Heat and gases", "სითბო და აირები"),
        "electricity": ("Electricity and magnetism", "ელექტრობა და მაგნეტიზმი"),
        "waves": ("Oscillations and waves", "რხევები და ტალღები"),
        "optics": ("Optics", "ოპტიკა"),
        "atomic": ("Atomic and nuclear physics", "ატომური და ბირთვული ფიზიკა"),
    },
    "literature": {
        "works": ("Knowing the works", "ნაწარმოებების ცოდნა"),
        "characters": ("Characters", "პერსონაჟები"),
        "text_analysis": ("Analysing a text", "ტექსტის ანალიზი"),
        "theory": ("Literary terms", "ლიტერატურული ტერმინები"),
        "essay": ("Written essay", "წერითი ნაშრომი"),
    },
    "civics": {
        "state": ("State and politics", "სახელმწიფო და პოლიტიკა"),
        "rights": ("Law and human rights", "სამართალი და ადამიანის უფლებები"),
        "economy": ("Economy", "ეკონომიკა"),
        "society": ("Society and culture", "საზოგადოება და კულტურა"),
        "sources": ("Working with sources", "წყაროებზე მუშაობა"),
    },
    "art": {
        "history": ("Art history", "ხელოვნების ისტორია"),
        "georgian": ("Georgian art", "ქართული ხელოვნება"),
        "analysis": ("Analysing a work", "ნამუშევრის ანალიზი"),
        "terms": ("Terms and techniques", "ტერმინები და ტექნიკა"),
    },
    "skills": {
        "verbal": ("Verbal reasoning", "ვერბალური აზროვნება"),
        "reading": ("Reading comprehension", "წაკითხულის გააზრება"),
        "quantitative": ("Quantitative reasoning", "მათემატიკური აზროვნება"),
        "logic": ("Logic", "ლოგიკა"),
        "data": ("Reading data", "მონაცემების ანალიზი"),
    },
}

# Foreign languages test the same skills.
_LANGUAGE = {
    "listening": ("Listening", "მოსმენა"),
    "reading": ("Reading", "კითხვა"),
    "vocabulary": ("Vocabulary", "ლექსიკა"),
    "grammar": ("Grammar", "გრამატიკა"),
    "dialogue": ("Conversation", "დიალოგი"),
    "writing": ("Writing", "წერა"),
}
for _subject in ("english", "german", "french", "russian", "ossetian"):
    TOPICS[_subject] = _LANGUAGE


def topic_keys(subject: str) -> list[str]:
    return list(TOPICS.get(subject, {}))


def clean_topic(subject: str, value: Any) -> str | None:
    """The topic key if it is one of the subject's topics, otherwise nothing."""
    key = str(value or "").strip().lower()
    return key if key in TOPICS.get(subject, {}) else None


def topic_name(subject: str, key: str, language: UiLanguage) -> str:
    english, georgian = TOPICS[subject][key]
    return georgian if language is UiLanguage.KA else english


@dataclass(frozen=True, slots=True)
class TopicLoss:
    """Points lost in one topic over some graded tests."""

    subject: str
    topic: str
    lost: float
    points: float
    tasks: int


def topic_losses(rows: Iterable[tuple[str, str, float, float]]) -> list[TopicLoss]:
    """Add up ``(subject, topic, points, earned)`` rows; the most points lost come first.

    Topics without lost points are left out. Ties go to the topic with the larger share lost.
    """
    totals: dict[tuple[str, str], list[float]] = {}
    for subject, topic, points, earned in rows:
        entry = totals.setdefault((subject, topic), [0, 0, 0])
        entry[0] += max(0, points - earned)
        entry[1] += points
        entry[2] += 1
    losses = [
        TopicLoss(subject=subject, topic=topic, lost=lost, points=points, tasks=int(tasks))
        for (subject, topic), (lost, points, tasks) in totals.items()
        if lost > 0
    ]
    return sorted(losses, key=lambda t: (-t.lost, -t.lost / t.points, t.subject, t.topic))
