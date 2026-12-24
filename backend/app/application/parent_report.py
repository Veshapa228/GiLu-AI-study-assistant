"""Weekly report to a parent: consent, content and sending.

A parent hears from GiLu only because their child typed the address in, so one invitation is all
they get until they confirm. Both the invitation and every report have a link that stops the
emails without an account.
"""

from __future__ import annotations

import hashlib
import logging
import smtplib
import threading
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Literal, cast
from urllib.parse import urlencode

from sqlalchemy import or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, sessionmaker

from app.ai.chat import ChatClient
from app.application.national_exams import (
    WEAK_TOPIC_TESTS,
    NationalExamService,
    focus_topic,
    percent,
)
from app.config.settings import Settings
from app.data.models.engagement import BlockedReportEmail, ParentContact, UserActivityDay
from app.data.models.study import NationalExamAttempt
from app.data.models.user import User
from app.domain.enums import UiLanguage
from app.domain.exceptions import (
    ConflictError,
    NotFoundError,
    RateLimitError,
    ServiceUnavailableError,
    ValidationError,
)
from app.domain.georgia_time import georgia_day
from app.domain.parent_report import (
    REPORT_DAYS,
    ExamResult,
    SubjectChange,
    WeeklyReport,
    due_slot,
)
from app.email.parent_report import invitation_email, report_content, report_email
from app.email.sender import EmailMessage, EmailSender
from app.security.emails import normalize_email
from app.security.rate_limit import InMemoryRateLimiter
from app.security.tokens import generate_token

logger = logging.getLogger(__name__)

ContactStatus = Literal["pending", "active", "stopped"]

# Invitations and resends together, counted over a day.
INVITES_PER_STUDENT = 4
INVITES_PER_ADDRESS = 3
INVITE_WINDOW_SECONDS = 24 * 3600

WEAK_TOPICS_SHOWN = 3
RETRY_AFTER = timedelta(hours=1)
CHECK_EVERY_SECONDS = 60.0
# Limits for one check, so uploaded documents never wait long behind emails. The rest follow a
# minute later. Several failures in a row usually mean the mail server is down.
MAX_PER_CHECK = 50
MAX_FAILURES_PER_CHECK = 3


def contact_status(contact: ParentContact) -> ContactStatus:
    if contact.stopped_at is not None:
        return "stopped"
    return "active" if contact.confirmed_at is not None else "pending"


def _email_hash(address: str) -> str:
    return hashlib.sha256(normalize_email(address).encode()).hexdigest()


def _link(settings: Settings, token: str, action: str) -> str:
    query = urlencode({"token": token, "action": action})
    return f"{settings.app_origin.rstrip('/')}/parent-report.html?{query}"


class ParentReportService:
    """The student's side (one parent per student) and the parent's links."""

    def __init__(
        self,
        session: Session,
        settings: Settings,
        mailer: EmailSender,
        limiter: InMemoryRateLimiter,
    ) -> None:
        self._session = session
        self._settings = settings
        self._mailer = mailer
        self._limiter = limiter

    # -- Student --------------------------------------------------------------------------------

    def get(self, user_id: uuid.UUID) -> ParentContact | None:
        return self._session.scalar(select(ParentContact).where(ParentContact.user_id == user_id))

    def save(self, user: User, *, email: str, language: UiLanguage) -> ParentContact:
        """Invite a parent, replace them with another one, or change the report's language."""
        address = normalize_email(email)
        if not address.isascii() or len(address) > 320:
            raise ValidationError(
                "Check the email address.",
                details={"field": "email", "reason": "parent_email_invalid"},
            )
        if address == normalize_email(user.email):
            raise ValidationError(
                "Enter your parent's email, not your own.",
                details={"field": "email", "reason": "parent_own_email"},
            )
        contact = self._locked(user.id)
        if contact is not None and contact.stopped_at is None and contact.email == address:
            contact.language = language.value
            return contact
        self._check_may_invite(user.id, address)
        now = datetime.now(UTC)
        if contact is None:
            contact = ParentContact(user_id=user.id)
            self._session.add(contact)
        contact.email = address
        contact.language = language.value
        # A new token: links in emails to the previous address must not act for this one.
        contact.token = generate_token()
        contact.invited_at = now
        contact.confirmed_at = None
        contact.stopped_at = None
        contact.last_report_at = None
        contact.retry_at = None
        try:
            self._session.flush()
        except IntegrityError as exc:  # the same form sent twice at the same moment
            raise ConflictError("A parent was just added. Reload the page.") from exc
        self._send_invitation(user, contact)
        return contact

    def resend(self, user: User) -> ParentContact:
        contact = self._locked(user.id)
        if contact is None:
            raise NotFoundError("No parent has been added.")
        if contact.stopped_at is not None:
            raise ConflictError(
                "Your parent chose not to get the report.", details={"reason": "parent_stopped"}
            )
        if contact.confirmed_at is not None:
            raise ConflictError(
                "Your parent has already agreed.", details={"reason": "parent_confirmed"}
            )
        self._check_may_invite(user.id, contact.email)
        contact.invited_at = datetime.now(UTC)
        self._send_invitation(user, contact)
        return contact

    def remove(self, user_id: uuid.UUID) -> None:
        contact = self._locked(user_id)
        if contact is not None:
            self._session.delete(contact)

    def _locked(self, user_id: uuid.UUID) -> ParentContact | None:
        """The current row, locked: the parent may be pressing "stop" at this moment."""
        return self._session.scalar(
            select(ParentContact)
            .where(ParentContact.user_id == user_id)
            .with_for_update()
            .execution_options(populate_existing=True)
        )

    def _check_may_invite(self, user_id: uuid.UUID, address: str) -> None:
        # Counted before the address is looked up, so addresses cannot be tried one by one.
        self._limit(f"parent-invite:user:{user_id}", INVITES_PER_STUDENT)
        if self._session.get(BlockedReportEmail, _email_hash(address)) is not None:
            # Says nothing about why, or that someone else once invited this person.
            raise ValidationError(
                "GiLu cannot write to this address.",
                details={"field": "email", "reason": "parent_email_unavailable"},
            )
        self._limit(f"parent-invite:address:{address}", INVITES_PER_ADDRESS)

    def _limit(self, key: str, limit: int) -> None:
        retry_after = self._limiter.hit(key, limit=limit, window_seconds=INVITE_WINDOW_SECONDS)
        if retry_after is not None:
            raise RateLimitError(
                "Too many invitations today. Please try again tomorrow.",
                details={"reason": "parent_invite_limit", "retry_after_seconds": retry_after},
            )

    def _send_invitation(self, user: User, contact: ParentContact) -> None:
        content = invitation_email(
            language=UiLanguage(contact.language),
            student_name=user.display_name,
            confirm_url=_link(self._settings, contact.token, "confirm"),
            stop_url=_link(self._settings, contact.token, "stop"),
        )
        try:
            self._mailer.send(
                EmailMessage(
                    to_address=contact.email,
                    subject=content.subject,
                    text_body=content.text_body,
                    html_body=content.html_body,
                )
            )
        except (OSError, smtplib.SMTPException) as exc:
            logger.warning("Parent invitation could not be sent: %s", type(exc).__name__)
            raise ServiceUnavailableError(
                "The invitation could not be sent. Please try again later.",
                details={"reason": "parent_invite_failed"},
            ) from exc

    # -- Parent, from the links in the emails ---------------------------------------------------

    def by_token(self, token: str) -> tuple[ParentContact, User]:
        return self._by_token(token, lock=False)

    def confirm(self, token: str) -> tuple[ParentContact, User]:
        """The parent agrees. An earlier "stop" stays: it is a final answer."""
        contact, user = self._by_token(token, lock=True)
        if contact.stopped_at is None and contact.confirmed_at is None:
            contact.confirmed_at = datetime.now(UTC)
        return contact, user

    def stop(self, token: str) -> tuple[ParentContact, User]:
        """The parent declines the invitation or stops the reports. Twice is fine."""
        contact, user = self._by_token(token, lock=True)
        if contact.stopped_at is None:
            contact.stopped_at = datetime.now(UTC)
            self._session.execute(
                insert(BlockedReportEmail)
                .values(email_hash=_email_hash(contact.email))
                .on_conflict_do_nothing()
            )
        return contact, user

    def _by_token(self, token: str, *, lock: bool) -> tuple[ParentContact, User]:
        statement = (
            select(ParentContact, User)
            .join(User, User.id == ParentContact.user_id)
            .where(ParentContact.token == token)
            .execution_options(populate_existing=True)
        )
        if lock:
            statement = statement.with_for_update(of=ParentContact)
        row = self._session.execute(statement).first()
        if row is None:
            raise NotFoundError("This link does not work any more.")
        return row[0], row[1]


# ---- Content ------------------------------------------------------------------------------------


def _finished_at(attempt: NationalExamAttempt) -> datetime:
    return attempt.submitted_at or attempt.created_at


def build_weekly_report(
    session: Session, settings: Settings, user: User, *, end: datetime
) -> WeeklyReport:
    """The seven days up to ``end``. Uses saved results only and never asks the AI."""
    start = end - timedelta(days=REPORT_DAYS)
    last_day = georgia_day(end)
    first_day = last_day - timedelta(days=REPORT_DAYS - 1)

    exams = NationalExamService(session, settings, cast(ChatClient, None))
    graded = sorted(
        (
            attempt
            for attempt in exams.list_attempts(user.id, limit=200)
            if attempt.status == "graded" and _finished_at(attempt) <= end
        ),
        key=_finished_at,
        reverse=True,
    )
    by_subject: dict[str, list[NationalExamAttempt]] = {}
    for attempt in graded:
        by_subject.setdefault(attempt.subject, []).append(attempt)

    this_week = [attempt for attempt in graded if _finished_at(attempt) > start]
    changes = []
    for subject in dict.fromkeys(attempt.subject for attempt in this_week):
        # A practice test about one weak topic says nothing next to a test of the whole subject.
        full = [attempt for attempt in by_subject[subject] if focus_topic(attempt) is None]
        if len(full) > 1 and _finished_at(full[0]) > start:
            changes.append(SubjectChange(subject, percent(full[0]), percent(full[1])))

    days = set(
        session.scalars(
            select(UserActivityDay.day).where(
                UserActivityDay.user_id == user.id,
                UserActivityDay.day.between(first_day, last_day),
            )
        )
    )
    # A test finished last Sunday evening, after that week's report, counts to the first day.
    days.update(max(georgia_day(_finished_at(attempt)), first_day) for attempt in this_week)

    recent = [a for items in by_subject.values() for a in items[:WEAK_TOPIC_TESTS]]
    return WeeklyReport(
        student_name=user.display_name,
        first_day=first_day,
        last_day=last_day,
        days_studied=len(days),
        tests=[
            ExamResult(
                subject=attempt.subject,
                year=attempt.year,
                official=attempt.kind == "official",
                topic=focus_topic(attempt),
                percent=percent(attempt),
                score=attempt.score or 0,
                max_score=attempt.max_score,
            )
            for attempt in this_week
        ],
        changes=changes,
        weak_topics=exams.weak_topics(recent)[:WEAK_TOPICS_SHOWN],
    )


# ---- Sending ------------------------------------------------------------------------------------


class ParentReportMailer:
    """Sends due reports from the worker, one parent per transaction."""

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
            logger.warning("Parent report check failed: %s", type(exc).__name__)
            return
        if sent:
            logger.info("Sent %d parent reports", sent)

    def send_due(self, *, now: datetime | None = None, stop: threading.Event | None = None) -> int:
        """Send the reports that are due; returns how many went out."""
        sent = failures = 0
        while sent < MAX_PER_CHECK and failures < MAX_FAILURES_PER_CHECK:
            if stop is not None and stop.is_set():
                break
            delivered = self._send_next(now or datetime.now(UTC))
            if delivered is None:
                break
            if delivered:
                sent += 1
            else:
                failures += 1
        return sent

    def _send_next(self, now: datetime) -> bool | None:
        """Send one report. False if it failed, None when nobody is waiting for one.

        The row stays locked while the email is sent, so no other worker can send it too, and
        a parent who presses "stop" meanwhile is not overwritten.
        """
        slot = due_slot(now)
        if slot is None:
            return None
        with self._session_factory() as session:
            row = session.execute(
                select(ParentContact, User)
                .join(User, User.id == ParentContact.user_id)
                .where(
                    ParentContact.stopped_at.is_(None),
                    # Someone who agrees on Tuesday hears from us on Sunday, not at once.
                    ParentContact.confirmed_at < slot,
                    or_(
                        ParentContact.last_report_at.is_(None),
                        ParentContact.last_report_at < slot,
                    ),
                    or_(ParentContact.retry_at.is_(None), ParentContact.retry_at <= now),
                    User.is_active.is_(True),
                    or_(User.banned_until.is_(None), User.banned_until <= now),
                )
                .order_by(ParentContact.confirmed_at, ParentContact.id)
                .limit(1)
                .with_for_update(skip_locked=True, of=ParentContact)
            ).first()
            if row is None:
                return None
            contact, user = row[0], row[1]
            user_id = user.id
            try:
                with session.begin_nested():
                    self._send(session, contact, user, end=slot)
            except Exception as exc:
                logger.warning("Parent report for user %s failed: %s", user_id, type(exc).__name__)
                contact.retry_at = now + RETRY_AFTER
                session.commit()
                return False
            contact.last_report_at = now
            contact.retry_at = None
            session.commit()
            return True

    def _send(self, session: Session, contact: ParentContact, user: User, *, end: datetime) -> None:
        language = UiLanguage(contact.language)
        report = build_weekly_report(session, self._settings, user, end=end)
        content = report_email(
            report_content(report, language),
            language=language,
            stop_url=_link(self._settings, contact.token, "stop"),
        )
        self._mailer.send(
            EmailMessage(
                to_address=contact.email,
                subject=content.subject,
                text_body=content.text_body,
                html_body=content.html_body,
            )
        )
