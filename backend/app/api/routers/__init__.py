"""API routers, combined into a single router mounted under ``/api/v1``."""

from fastapi import APIRouter

from app.api.routers import (
    account,
    admin,
    auth,
    competitions,
    conversations,
    decks,
    documents,
    exams,
    flashcards,
    health,
    messages,
    national_exams,
    notes,
    notifications,
    oauth,
    parent_report,
    profiles,
    progress,
    public,
    quizzes,
    reminders,
    search,
    social,
    subjects,
)

api_router = APIRouter()
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(account.router)
api_router.include_router(admin.router)
api_router.include_router(subjects.router)
api_router.include_router(documents.router)
api_router.include_router(conversations.router)
api_router.include_router(notes.router)
api_router.include_router(quizzes.router)
api_router.include_router(exams.router)
api_router.include_router(national_exams.router)
api_router.include_router(decks.router)
api_router.include_router(flashcards.router)
api_router.include_router(progress.router)
api_router.include_router(search.router)
api_router.include_router(notifications.router)
api_router.include_router(social.router)
api_router.include_router(messages.router)
api_router.include_router(competitions.router)
api_router.include_router(profiles.router)
api_router.include_router(public.router)
api_router.include_router(parent_report.router)
api_router.include_router(parent_report.public_router)
api_router.include_router(reminders.router)
api_router.include_router(oauth.router)
