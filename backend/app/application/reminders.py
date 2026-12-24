"""Reminder emails for students who asked for them and have not studied for a few days.

Opt-in only: a student without a ``StudyReminder`` row was never asked and gets nothing.
"""

from __future__ import annotations

import logging
import threading
import time
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import cast
from urllib.parse import urlencode

from sqlalchemy import exists, func, or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session, sessionmaker

from app.ai.chat import ChatClient
from app.application.national_exams import NationalExamService
from app.config.settings import Settings
from app.data.models.engagement import StudyReminder, UserActivityDay
from app.data.models.user import User
from app.domain.enums import UiLanguage
from app.domain.exam_names import exam_title, subject_name
from app.domain.exam_topics import topic_name
from app.domain.exceptions import NotFoundError
from app.domain.georgia_time import GEORGIA, day_start, georgia_day
from app.email.reminder_email import (
    ReminderEmailContent,
    ReminderReason,
    UnfinishedTest,
    WeakTopic,
    reminder_email,
)
from app.email.sender import EmailMessage, EmailSender
from app.security.tokens import generate_token

logger = logging.getLogger(__name__)

QUIET_DAYS = 3  # whole calendar days in Georgia without any visit
SEND_FROM_HOUR = 17
SEND_UNTIL_HOUR = 20
SPACING = timedelta(days=3)
MAX_UNANSWERED = 3
RETRY_AFTER = timedelta(hours=1)

CHECK_EVERY_SECONDS = 60.0
# Limits for one check, so uploaded documents never wait long behind emails. The rest follow a
# minute later. Several failures in a row usually mean the mail server is down.
MAX_PER_CHECK = 50
MAX_FAILURES_PER_CHECK = 3


class ReminderService:
    """A student's own choice about reminders."""

    def __init__(self, session: Session) -> None:
        self._session = session

    def get(self, user_id: uuid.UUID) -> bool | None:
        """On, off, or None when the student was not asked yet."""
        return self._session.scalar(
            select(StudyReminder.enabled).where(StudyReminder.user_id == user_id)
        )

    def set(self, user_id: uuid.UUID, *, enabled: bool) -> None:
        """Save the choice. The link token stays, so links in older emails keep working."""
        statement = insert(StudyReminder).values(
            user_id=user_id, enabled=enabled, token=generate_token(), unanswered=0
        )
        self._session.execute(
            statement.on_conflict_do_update(
                index_elements=[StudyReminder.user_id],
                set_={"enabled": enabled, "unanswered": 0, "updated_at": func.now()},
            )
        )

    def stop_by_token(self, token: str) -> None:
        """Turn reminders off from the link in an email. Using it twice is fine."""
        found = self._session.scalar(
            update(StudyReminder)
            .where(StudyReminder.token == token)
            .values(enabled=False)
            .returning(StudyReminder.user_id)
        )
        if found is None:
            raise NotFoundError("This link does not work any more.")


@dataclass(frozen=True, slots=True)
class _Claim:
    user_id: uuid.UUID
    previous_sent_at: datetime | None


def in_sending_hours(now: datetime) -> bool:
    return SEND_FROM_HOUR <= now.astimezone(GEORGIA).hour < SEND_UNTIL_HOUR


def claim_next(session: Session, now: datetime) -> _Claim | None:
    """Pick one student who should get a reminder now and count it as sent; the caller commits.

    Counting first means a crash can lose one reminder but never send it twice, and that no
    lock is held (blocking the student's own requests) while the mail server answers.
    """
    if not in_sending_hours(now):
        return None
    first_quiet_day = georgia_day(now) - timedelta(days=QUIET_DAYS)
    row = session.scalar(
        select(StudyReminder)
        .join(User, User.id == StudyReminder.user_id)
        .where(
            StudyReminder.enabled.is_(True),
            StudyReminder.unanswered < MAX_UNANSWERED,
            or_(StudyReminder.last_sent_at.is_(None), StudyReminder.last_sent_at <= now - SPACING),
            or_(StudyReminder.retry_at.is_(None), StudyReminder.retry_at <= now),
            User.is_active.is_(True),
            User.email_verified_at.is_not(None),
            or_(User.banned_until.is_(None), User.banned_until <= now),
            User.created_at < day_start(first_quiet_day),
            ~exists().where(
                UserActivityDay.user_id == StudyReminder.user_id,
                UserActivityDay.day >= first_quiet_day,
            ),
        )
        .order_by(StudyReminder.last_sent_at.asc().nulls_first(), StudyReminder.user_id)
        .limit(1)
        .with_for_update(skip_locked=True, of=StudyReminder)
    )
    if row is None:
        return None
    claim = _Claim(user_id=row.user_id, previous_sent_at=row.last_sent_at)
    row.last_sent_at = now
    row.unanswered += 1
    row.retry_at = None
    return claim


def release_claim(session: Session, claim: _Claim, now: datetime) -> None:
    """The email did not go out: undo the claim and try again in about an hour."""
    session.execute(
        update(StudyReminder)
        .where(StudyReminder.user_id == claim.user_id)
        .values(
            last_sent_at=claim.previous_sent_at,
            # The student may have come back (0) since the claim.
            unanswered=func.greatest(StudyReminder.unanswered - 1, 0),
            retry_at=now + RETRY_AFTER,
        )
    )


def reminder_reason(
    session: Session, settings: Settings, user_id: uuid.UUID, language: UiLanguage
) -> tuple[ReminderReason, str]:
    """What to write about, and the page the button opens."""
    # Reading saved results never asks the AI, so no client is needed here.
    exams = NationalExamService(session, settings, cast(ChatClient, None))
    progress = exams.progress(user_id)
    if progress.in_progress:
        attempt = progress.in_progress[0]
        title = exam_title(attempt.subject, attempt.year, attempt.variant, language)
        query = urlencode({"attempt": str(attempt.id)})
        return UnfinishedTest(title), f"/national-exam.html?{query}"
    if progress.weak_topics:
        weakest = progress.weak_topics[0]
        return (
            WeakTopic(
                topic=topic_name(weakest.subject, weakest.topic, language),
                subject=subject_name(weakest.subject, language),
            ),
            f"/exams.html?{urlencode({'subject': weakest.subject})}",
        )
    return None, "/exams.html"


def build_reminder(
    session: Session, settings: Settings, user: User, token: str
) -> ReminderEmailContent:
    language = UiLanguage(user.ui_language)
    origin = settings.app_origin.rstrip("/")
    reason, path = reminder_reason(session, settings, user.id, language)
    stop_query = urlencode({"token": token, "lang": language.value})
    return reminder_email(
        language=language,
        display_name=user.display_name,
        reason=reason,
        action_url=f"{origin}{path}",
        stop_url=f"{origin}/reminders.html?{stop_query}",
    )


class ReminderMailer:
    """Sends due reminders from the worker, one student at a time."""

    def __init__(
        self, session_factory: sessionmaker[Session], settings: Settings, mailer: EmailSender
    ) -> None:
        self._session_factory = session_factory
        self._settings = settings
        self._mailer = mailer
        self._next_check = 0.0

    def run_if_due(self, stop: threading.Event) -> None:
        """Called on every worker cycle, busy or idle; checks at most once a minute."""
        if time.monotonic() < self._next_check:
            return
        self._next_check = time.monotonic() + CHECK_EVERY_SECONDS
        try:
            sent = self.send_due(stop=stop)
        except Exception as exc:
            # Only the type is logged: driver messages can contain host details.
            logger.warning("Reminder check failed: %s", type(exc).__name__)
            return
        if sent:
            logger.info("Sent %d study reminders", sent)

    def send_due(self, *, now: datetime | None = None, stop: threading.Event | None = None) -> int:
        """Send the reminders that are due; returns how many went out."""
        sent = failures = 0
        while sent < MAX_PER_CHECK and failures < MAX_FAILURES_PER_CHECK:
            if stop is not None and stop.is_set():
                break
            moment = now or datetime.now(UTC)
            with self._session_factory() as session:
                claim = claim_next(session, moment)
                session.commit()
            if claim is None:
                break
            try:
                delivered = self._deliver(claim)
            except Exception as exc:
                failures += 1
                logger.warning("Reminder for user %s failed: %s", claim.user_id, type(exc).__name__)
                with self._session_factory() as session:
                    release_claim(session, claim, moment)
                    session.commit()
            else:
                sent += delivered
        return sent

    def _deliver(self, claim: _Claim) -> bool:
        with self._session_factory() as session:
            row = session.get(StudyReminder, claim.user_id)
            user = session.get(User, claim.user_id)
            if row is None or user is None or not row.enabled:
                return False  # deleted or turned off a moment ago
            content = build_reminder(session, self._settings, user, row.token)
            message = EmailMessage(
                to_address=user.email,
                subject=content.subject,
                text_body=content.text_body,
                html_body=content.html_body,
            )
        self._mailer.send(message)
        return True
