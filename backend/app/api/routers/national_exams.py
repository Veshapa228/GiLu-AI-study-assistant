"""Georgian national exams: the last two years' tests, taken and graded in GiLu."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, File, Form, Query, Request, Response, UploadFile, status
from pydantic import BaseModel, Field

from app.ai.study_prompts import language_name
from app.api.dependencies import CurrentAuthDep, DbSessionDep, SettingsDep, StorageDep
from app.api.routers.documents import _read_upload_streaming
from app.application.national_exams import (
    PAST_EXAMS,
    SOURCE_PAGES,
    SUBJECTS,
    NationalExamService,
    file_url,
    find_past_exam,
    focus_topic,
    percent,
    public_questions,
)
from app.data.models.study import NationalExamAttempt
from app.domain.attachments import ATTACHMENT_MAX_BYTES
from app.domain.exceptions import NotFoundError

router = APIRouter(prefix="/national-exams", tags=["national-exams"])

# Subject names for the AI that writes similar tests (the tests are in Georgian).
_SUBJECT_NAMES = {
    "georgian": "Georgian language and literature",
    "english": "English",
    "german": "German",
    "french": "French",
    "russian": "Russian",
    "math": "Mathematics",
    "history": "History",
    "geography": "Geography",
    "biology": "Biology",
    "chemistry": "Chemistry",
    "physics": "Physics",
    "literature": "Literature",
    "civics": "Civic education",
    "art": "Fine and applied arts",
    "skills": "General skills",
    "ossetian": "Ossetian",
}


class PastExamOut(BaseModel):
    id: str
    year: int
    subject: str
    variant: str
    test_url: str
    has_audio: bool


class SourcePageOut(BaseModel):
    year: int
    url: str


class PastExamCatalogOut(BaseModel):
    subjects: list[str]
    sources: list[SourcePageOut]
    items: list[PastExamOut]


class AttemptCreate(BaseModel):
    kind: Literal["official", "generated"] = "official"
    # Generated tests only: practise one topic of the subject.
    topic: str | None = Field(default=None, max_length=40)


class AttemptSubmit(BaseModel):
    answers: dict[Annotated[str, Field(max_length=12)], Annotated[str, Field(max_length=6000)]] = (
        Field(default_factory=dict, max_length=150)
    )
    language: str | None = Field(default=None, max_length=8)


class AttemptSummaryOut(BaseModel):
    id: UUID
    exam_id: str
    year: int
    subject: str
    variant: str
    kind: str
    # Set when a practice test is about one topic only.
    focus_topic: str | None
    status: str
    score: int | None
    max_score: int
    percent: int | None
    question_count: int
    time_limit_minutes: int | None
    created_at: datetime
    submitted_at: datetime | None


class AnswerPhotoOut(BaseModel):
    id: str
    number: str
    url: str


class AttemptOut(AttemptSummaryOut):
    questions: list[dict[str, Any]]
    answers: dict[str, str] | None
    # Photos of handwritten work for written tasks (served to the owner only).
    photos: list[AnswerPhotoOut]
    results: list[dict[str, Any]] | None
    # The official files, for reading the test (and, once graded, the answer key).
    test_url: str | None
    audio_url: str | None
    key_url: str | None


class AttemptListOut(BaseModel):
    items: list[AttemptSummaryOut]


class SubjectProgressOut(BaseModel):
    subject: str
    attempts: int
    best_percent: int
    last_percent: int
    last_exam_id: str


class NationalWeakTopicOut(BaseModel):
    subject: str
    # A key of the subject's topics; the web app has the names under national.topic.*
    topic: str
    lost: float
    points: float
    tasks: int


class ProgressOut(BaseModel):
    graded: int
    average_percent: int | None
    subjects: list[SubjectProgressOut]
    weak_topics: list[NationalWeakTopicOut]
    recent: list[AttemptSummaryOut]
    in_progress: list[AttemptSummaryOut]


def _summary(attempt: NationalExamAttempt) -> AttemptSummaryOut:
    return AttemptSummaryOut(
        id=attempt.id,
        exam_id=attempt.exam_id,
        year=attempt.year,
        subject=attempt.subject,
        variant=attempt.variant,
        kind=attempt.kind,
        focus_topic=focus_topic(attempt),
        status=attempt.status,
        score=attempt.score,
        max_score=attempt.max_score,
        percent=percent(attempt) if attempt.status == "graded" else None,
        question_count=len(attempt.questions),
        time_limit_minutes=attempt.time_limit_minutes,
        created_at=attempt.created_at,
        submitted_at=attempt.submitted_at,
    )


def _photo_out(attempt: NationalExamAttempt, photo: dict[str, Any]) -> AnswerPhotoOut:
    return AnswerPhotoOut(
        id=str(photo["id"]),
        number=str(photo["number"]),
        url=f"/api/v1/national-exams/attempts/{attempt.id}/photos/{photo['id']}",
    )


def _attempt_out(
    attempt: NationalExamAttempt, results: list[dict[str, Any]] | None = None
) -> AttemptOut:
    exam = find_past_exam(attempt.exam_id)
    official = attempt.kind == "official"
    graded = attempt.status == "graded"
    return AttemptOut(
        **_summary(attempt).model_dump(),
        questions=public_questions(attempt),
        answers=attempt.answers,
        photos=[_photo_out(attempt, photo) for photo in attempt.photos or []],
        results=(results or attempt.results) if graded else None,
        test_url=file_url(exam.test) if official else None,
        audio_url=file_url(exam.audio) if official and exam.audio else None,
        key_url=file_url(exam.key) if official and graded and exam.key else None,
    )


def _service(request: Request, session: DbSessionDep, settings: SettingsDep) -> NationalExamService:
    return NationalExamService(session, settings, request.app.state.chat)


@router.get("")
def list_past_exams(auth: CurrentAuthDep) -> PastExamCatalogOut:
    """The tests of the last two years."""
    return PastExamCatalogOut(
        subjects=list(SUBJECTS),
        sources=[SourcePageOut(year=year, url=url) for year, url in SOURCE_PAGES.items()],
        items=[
            PastExamOut(
                id=exam.id,
                year=exam.year,
                subject=exam.subject,
                variant=exam.variant,
                test_url=file_url(exam.test),
                has_audio=exam.audio is not None,
            )
            for exam in PAST_EXAMS
        ],
    )


@router.post("/{exam_id}/attempts", status_code=status.HTTP_201_CREATED)
def start_attempt(
    exam_id: str,
    body: AttemptCreate,
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
) -> AttemptOut:
    """Start the official test, or a similar one the AI writes in its style."""
    exam = find_past_exam(exam_id)
    attempt = _service(request, session, settings).start(
        auth.user.id,
        exam_id,
        kind=body.kind,
        subject_name=_SUBJECT_NAMES[exam.subject],
        topic=body.topic,
    )
    session.commit()
    return _attempt_out(attempt)


@router.get("/attempts")
def list_attempts(
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
    limit: Annotated[int, Query(ge=1, le=100)] = 50,
) -> AttemptListOut:
    attempts = _service(request, session, settings).list_attempts(auth.user.id, limit=limit)
    return AttemptListOut(items=[_summary(a) for a in attempts])


@router.get("/progress")
def progress(
    request: Request, auth: CurrentAuthDep, session: DbSessionDep, settings: SettingsDep
) -> ProgressOut:
    """Scores per subject and the latest tests, for the dashboard."""
    data = _service(request, session, settings).progress(auth.user.id)
    return ProgressOut(
        graded=data.graded,
        average_percent=data.average_percent,
        subjects=[
            SubjectProgressOut(
                subject=s.subject,
                attempts=s.attempts,
                best_percent=s.best_percent,
                last_percent=s.last_percent,
                last_exam_id=s.last_exam_id,
            )
            for s in data.subjects
        ],
        weak_topics=[
            NationalWeakTopicOut(
                subject=w.subject, topic=w.topic, lost=w.lost, points=w.points, tasks=w.tasks
            )
            for w in data.weak_topics
        ],
        recent=[_summary(a) for a in data.recent],
        in_progress=[_summary(a) for a in data.in_progress],
    )


@router.get("/attempts/{attempt_id}")
def get_attempt(
    attempt_id: UUID,
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
) -> AttemptOut:
    service = _service(request, session, settings)
    attempt = service.get(auth.user.id, attempt_id)
    return _attempt_out(attempt, service.results_with_topics(attempt))


@router.post("/attempts/{attempt_id}/submit")
def submit_attempt(
    attempt_id: UUID,
    body: AttemptSubmit,
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
    storage: StorageDep,
) -> AttemptOut:
    """Grade the answers: choices against the official key, written answers (typed or
    photographed) by the AI."""
    attempt = _service(request, session, settings).submit(
        auth.user.id,
        attempt_id,
        body.answers,
        feedback_language=language_name(body.language),
        read_file=storage.read,
    )
    session.commit()
    return _attempt_out(attempt)


@router.post("/attempts/{attempt_id}/photos", status_code=status.HTTP_201_CREATED)
def add_answer_photo(
    attempt_id: UUID,
    number: Annotated[str, Form(max_length=10)],
    file: Annotated[UploadFile, File()],
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
    storage: StorageDep,
) -> AnswerPhotoOut:
    """Add a photo of handwritten work to a written task of an open test."""
    data = _read_upload_streaming(file, max_bytes=ATTACHMENT_MAX_BYTES)
    service = _service(request, session, settings)
    photo = service.add_photo(
        auth.user.id,
        attempt_id,
        number=number,
        name=file.filename,
        data=data,
        save=lambda photo_id, content: storage.save_attachment(
            user_id=auth.user.id, attachment_id=photo_id, data=content
        ),
    )
    session.commit()
    return _photo_out(service.get(auth.user.id, attempt_id), photo)


@router.get("/attempts/{attempt_id}/photos/{photo_id}")
def get_answer_photo(
    attempt_id: UUID,
    photo_id: UUID,
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
    storage: StorageDep,
) -> Response:
    """A photo of the student's answer, for the student only."""
    photo = _service(request, session, settings).photo(auth.user.id, attempt_id, photo_id)
    try:
        data = storage.read(str(photo["key"]))
    except FileNotFoundError as exc:
        raise NotFoundError("Photo not found.") from exc
    return Response(
        content=data,
        media_type=str(photo["content_type"]),
        headers={
            "Cache-Control": "private, max-age=3600",
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'; sandbox",
        },
    )


@router.delete("/attempts/{attempt_id}/photos/{photo_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_answer_photo(
    attempt_id: UUID,
    photo_id: UUID,
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
    storage: StorageDep,
) -> Response:
    key = _service(request, session, settings).remove_photo(auth.user.id, attempt_id, photo_id)
    session.commit()
    storage.delete(key)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete("/attempts/{attempt_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_attempt(
    attempt_id: UUID,
    request: Request,
    auth: CurrentAuthDep,
    session: DbSessionDep,
    settings: SettingsDep,
    storage: StorageDep,
) -> Response:
    keys = _service(request, session, settings).delete(auth.user.id, attempt_id)
    session.commit()
    for key in keys:
        storage.delete(key)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
