"""Exam topics: the fixed list, adding up lost points, and the web app's names."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

from app.ai.national_prompts import build_generate_prompt, build_sheet_prompt
from app.application.national_exams import SUBJECTS, validate_generated, validate_sheet
from app.domain.exam_topics import TOPICS, clean_topic, topic_losses

I18N = Path(__file__).resolve().parents[1] / "frontend" / "js" / "i18n"
LANGUAGES = {"english", "german", "french", "russian", "ossetian"}


def test_every_subject_has_topics() -> None:
    assert set(TOPICS) == set(SUBJECTS)


@pytest.mark.parametrize(("language", "index"), [("en", 0), ("ka", 1)])
def test_the_web_app_uses_the_same_names(language: str, index: int) -> None:
    text = (I18N / f"{language}.js").read_text(encoding="utf-8")
    shown = dict(re.findall(r"'national\.topic\.([a-z_.]+)': '([^']+)'", text))
    expected = {
        f"{'language' if subject in LANGUAGES else subject}.{key}": names[index]
        for subject, topics in TOPICS.items()
        for key, names in topics.items()
    }
    assert shown == expected


def test_topic_losses_put_the_most_expensive_topic_first() -> None:
    losses = topic_losses(
        [
            ("math", "functions", 4, 1),
            ("math", "plane_geometry", 3, 0),
            ("math", "plane_geometry", 2, 0.5),
            ("math", "numbers", 5, 5),  # nothing lost: left out
            ("english", "functions", 2, 0),
        ]
    )
    assert [(t.subject, t.topic, t.lost, t.points, t.tasks) for t in losses] == [
        ("math", "plane_geometry", 4.5, 5, 2),
        ("math", "functions", 3, 4, 1),
        ("english", "functions", 2, 2, 1),
    ]


def test_topics_from_the_ai_are_kept_only_when_known() -> None:
    assert clean_topic("math", " Plane_Geometry ") == "plane_geometry"
    assert clean_topic("math", "essay") is None
    assert clean_topic("math", None) is None
    sheet = validate_sheet(
        {
            "questions": [
                {"number": "1", "points": 1, "topic": "functions"},
                {"number": "2", "points": 1, "topic": "cooking"},
            ]
        },
        "math",
    )
    assert [q.get("topic") for q in sheet["questions"]] == ["functions", None]
    test = validate_generated(
        {"questions": [{"kind": "open", "text": "Task", "points": 2, "topic": "functions"}]}, "math"
    )
    assert test[0]["topic"] == "functions"


def test_prompts_list_the_topics_and_can_focus_on_one() -> None:
    assert "one of: functions, numbers" in build_sheet_prompt(
        "t", "k", "1", ["functions", "numbers"]
    )

    def prompt(topics: list[str]) -> str:
        return build_generate_prompt(
            test_text="t", subject_name="Math", choice_count=1, open_count=1, topics=topics
        )

    assert "EVERY task" not in prompt(["functions", "numbers"])
    assert 'EVERY task must test "functions"' in prompt(["functions"])
