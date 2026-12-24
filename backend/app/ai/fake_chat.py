"""Deterministic chat client for tests and offline development."""

from __future__ import annotations

import json
import re
from collections.abc import Iterator

from app.ai.chat import ChatMessage, ChatStream, ChatUsage
from app.ai.diagram_prompts import DIAGRAM_MARKER
from app.ai.national_prompts import (
    ANSWERS_END,
    ANSWERS_START,
    GENERATE_MARKER,
    GRADE_MARKER,
    QUESTIONS_END,
    QUESTIONS_START,
    SHEET_MARKER,
    TOPICS_MARKER,
)
from app.ai.study_prompts import (
    EXCERPT_END,
    EXCERPT_START,
    FLASHCARDS_MARKER,
    NOTE_END,
    NOTE_START,
    NOTES_MARKER,
    PHOTO_MARKER,
    QUIZ_MARKER,
    TRANSLATE_MARKER,
)

_NOT_FOUND = (
    "I could not find that in your uploaded materials. "
    "Try asking about a topic that appears in your documents."
)


class FakeChatClient:
    def __init__(self, *, model: str = "fake-chat-v1") -> None:
        self._model = model

    @property
    def model(self) -> str:
        return self._model

    @property
    def provider(self) -> str:
        return "fake"

    def stream(
        self, messages: list[ChatMessage], *, max_completion_tokens: int | None = None
    ) -> ChatStream:
        text, usage = self.complete(messages)
        stream = ChatStream(_deltas=iter(()))

        def deltas() -> Iterator[str]:
            try:
                for index in range(0, len(text), 24):
                    yield text[index : index + 24]
            finally:
                stream.usage = usage

        stream._deltas = deltas()  # noqa: SLF001
        return stream

    def complete(
        self, messages: list[ChatMessage], *, max_completion_tokens: int | None = None
    ) -> tuple[str, ChatUsage]:
        user = next((m.content for m in reversed(messages) if m.role == "user"), "")
        # Fake study prompts and RAG may split static + context across system messages.
        context = "\n\n".join(m.content for m in messages if m.role == "system")

        from app.ai.prompts import TUTOR_MARKER

        if SHEET_MARKER in context:
            answer = self._national_sheet(context)
        elif GRADE_MARKER in context:
            answer = self._national_grade(context)
        elif GENERATE_MARKER in context:
            answer = self._national_generate(context)
        elif TOPICS_MARKER in context:
            answer = self._national_topics(context)
        elif TUTOR_MARKER in context:
            answer = (
                "Let's work it out together. What do you already know about this? "
                "Hint: start from the definition in your notes. What is the first step?"
            )
        elif PHOTO_MARKER in context:
            pages = sum(len(m.images) for m in messages)
            answer = (
                f"# Photo notes ({pages} photos)\n\n## Photosynthesis\n\n"
                "Plants use chlorophyll to turn light energy into chemical energy (ATP). "
                "The light reactions happen in the thylakoids; the Calvin cycle fixes carbon "
                "dioxide in the stroma.\n\n$$6CO_2 + 6H_2O \\to C_6H_{12}O_6 + 6O_2$$\n"
            )
        elif TRANSLATE_MARKER in context:
            body = user.split(NOTE_START, 1)[-1].split(NOTE_END, 1)[0].strip()
            language = "Georgian" if "into Georgian" in context else "English"
            answer = f"[{language}] {body}"
        elif NOTES_MARKER in context:
            answer = self._notes(context)
        elif QUIZ_MARKER in context:
            answer = self._quiz(context)
        elif FLASHCARDS_MARKER in context:
            answer = self._flashcards(context)
        elif DIAGRAM_MARKER in context:
            answer = self._diagram()
        else:
            answer = self._rag_chat(context, user)

        usage = ChatUsage(
            input_tokens=sum(max(1, len(m.content.split())) for m in messages),
            output_tokens=max(1, len(answer.split())),
            model=self._model,
            provider="fake",
            finish_reason="stop",
        )
        return answer, usage

    @staticmethod
    def _topic_list(context: str) -> list[str]:
        found = re.search(r"one of: ([a-z_, ]+)", context)
        return found.group(1).split(", ") if found else ["other"]

    @staticmethod
    def _national_topics(context: str) -> str:
        numbers = json.loads(context.split("Tasks: ", 1)[1].split("\n", 1)[0])
        topics = context.split("Topics: ", 1)[1].split("\n", 1)[0].split(", ")
        return json.dumps({n: topics[i % len(topics)] for i, n in enumerate(numbers)})

    @staticmethod
    def _national_sheet(context: str) -> str:
        letters = ["ა", "ბ", "გ", "დ"]
        questions: list[dict[str, object]] = [
            {
                "number": str(n),
                "points": 1,
                "kind": "choice",
                "options": letters,
                "answer": letters[n % 4],
            }
            for n in range(1, 7)
        ]
        questions += [
            {"number": "7", "points": 3, "kind": "open"},
            {"number": "8", "points": 4, "kind": "open"},
        ]
        topics = FakeChatClient._topic_list(context)
        for index, question in enumerate(questions):
            question["topic"] = topics[index % len(topics)]
        return json.dumps({"duration_minutes": 30, "questions": questions}, ensure_ascii=False)

    @staticmethod
    def _national_grade(context: str) -> str:
        def section(start: str, end: str) -> str:
            return context.split(start, 1)[-1].split(end, 1)[0]

        questions = json.loads(section(QUESTIONS_START, QUESTIONS_END))
        answers = json.loads(section(ANSWERS_START, ANSWERS_END))
        graded = []
        for question in questions:
            answer = answers.get(str(question["number"]), {})
            text = str(answer.get("text", "") if isinstance(answer, dict) else answer).strip()
            photos = answer.get("photos", []) if isinstance(answer, dict) else []
            # Photos and long answers get full marks, short ones half, empty ones none.
            points = int(question["points"])
            earned = points if photos or len(text) >= 20 else (points // 2 if text else 0)
            graded.append(
                {
                    "number": question["number"],
                    "earned": earned,
                    "feedback": "Good, complete answer." if earned == points else "Too short.",
                }
            )
        return json.dumps(graded, ensure_ascii=False)

    @staticmethod
    def _national_generate(context: str) -> str:
        counts = re.findall(r"exactly\s+(\d+)", context)
        choices = int(counts[0]) if counts else 5
        opens = int(counts[1]) if len(counts) > 1 else 2
        questions: list[dict[str, object]] = [
            {
                "number": str(n),
                "points": 1,
                "kind": "choice",
                "text": f"Practice task {n}: which option is correct?",
                "options": [f"Option {k + 1}" for k in range(4)],
                "answer": n % 4,
                "explanation": "Because the fake AI says so.",
            }
            for n in range(1, choices + 1)
        ]
        questions += [
            {
                "number": str(choices + n),
                "points": 3,
                "kind": "open",
                "text": f"Written task {n}: explain your reasoning.",
                "rubric": "A full explanation earns 3 points.",
            }
            for n in range(1, opens + 1)
        ]
        topics = FakeChatClient._topic_list(context)
        for index, question in enumerate(questions):
            question["topic"] = topics[index % len(topics)]
        return json.dumps({"questions": questions}, ensure_ascii=False)

    def _rag_chat(self, context: str, user: str) -> str:
        from app.ai.prompts import (
            EXCERPT_END,
            EXCERPT_START,
            WEB_END,
            WEB_SECTION_HEADING,
            WEB_START,
        )

        if EXCERPT_START in context and EXCERPT_END in context:
            body = context.split(EXCERPT_START, 1)[1].split(EXCERPT_END, 1)[0]
            if "[no relevant excerpts]" in body.lower() or not body.strip():
                answer = _NOT_FOUND
            else:
                answer = (
                    f"Based on your materials: {body.strip()[:400]}\n\n"
                    f"(Fake answer to: {user[:120]})"
                )
        else:
            answer = _NOT_FOUND

        if WEB_START in context and WEB_END in context:
            web_body = context.split(WEB_START, 1)[1].split(WEB_END, 1)[0].strip()
            if web_body:
                answer = f"{answer}\n\n{WEB_SECTION_HEADING}\n{web_body[:500]}"
        return answer

    def _notes(self, context: str) -> str:
        snippet = self._excerpt_snippet(context)
        if not snippet:
            return "# Insufficient material\n\nNot enough excerpts to write notes."
        return (
            f"# Study notes\n\n"
            f"## Key points\n"
            f"- {snippet[:180]}\n"
            f"- Review related definitions from your uploads.\n"
        )

    def _quiz(self, context: str) -> str:
        count = self._requested_count(context, default=3)
        snippet = self._excerpt_snippet(context) or "uploaded material"
        items = []
        for index in range(count):
            if index % 2 == 0:
                items.append(
                    {
                        "question_type": "mcq",
                        "question_text": f"What is related to: {snippet[:60]}? ({index + 1})",
                        "options": ["Option A", "Option B", "Option C", "Option D"],
                        "correct_answer": "Option A",
                        "explanation": f"Supported by excerpt: {snippet[:80]}",
                        "topic": "General",
                        "source_index": 1,
                    }
                )
            else:
                items.append(
                    {
                        "question_type": "tf",
                        "question_text": f"The materials discuss: {snippet[:60]} ({index + 1})",
                        "options": ["True", "False"],
                        "correct_answer": "True",
                        "explanation": f"Supported by excerpt: {snippet[:80]}",
                        "topic": "General",
                        "source_index": 1,
                    }
                )
        return json.dumps(items)

    def _flashcards(self, context: str) -> str:
        count = self._requested_count(context, default=4)
        snippet = self._excerpt_snippet(context) or "topic"
        items = [
            {
                "front": f"Term {index + 1} from materials",
                "back": f"{snippet[:100]} (card {index + 1})",
                "topic": "General",
            }
            for index in range(count)
        ]
        return json.dumps(items)

    def _diagram(self) -> str:
        # One node of every kind, so the frontend renderer can be tried offline.
        diagram = {
            "title": "How the ideas connect",
            "nodes": [
                {"id": "idea", "kind": "concept", "label": "Main idea", "detail": "The topic"},
                {"id": "rule", "kind": "formula", "latex": "y = x^2", "label": "Rule"},
                {"id": "shape", "kind": "graph", "fn": "x^2", "domain": [-3, 3], "label": "Shape"},
                {"id": "note", "kind": "text", "label": "An example from the answer"},
            ],
            "edges": [
                {"from": "idea", "to": "rule", "label": "described by"},
                {"from": "rule", "to": "shape", "label": "drawn as"},
                {"from": "idea", "to": "note", "label": "for example"},
            ],
        }
        return json.dumps(diagram)

    def _excerpt_snippet(self, context: str) -> str:
        # Study prompts fence excerpts with the same markers as RAG chat (SEC-06).
        if EXCERPT_START not in context or EXCERPT_END not in context:
            return ""
        body = context.split(EXCERPT_START, 1)[1].split(EXCERPT_END, 1)[0].strip()
        if not body or "[no relevant excerpts]" in body.lower():
            return ""
        return re.sub(r"\s+", " ", body)[:240]

    def _requested_count(self, context: str, *, default: int) -> int:
        match = re.search(r"exactly\s+(\d+)", context, flags=re.IGNORECASE)
        if not match:
            return default
        return max(1, min(20, int(match.group(1))))
