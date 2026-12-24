"""Authentication use cases (FR-AUTH-1 … FR-AUTH-5)."""

from __future__ import annotations

import logging
import smtplib
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from urllib.parse import urlencode

from sqlalchemy import delete, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.application.activity import record_visit
from app.application.usernames import is_username_taken, pick_free_username
from app.config.settings import Settings
from app.data.models.user import PendingOAuthSignup, SecurityToken, User, UserSession
from app.data.repositories.login_attempts import LoginAttemptRepository
from app.data.repositories.security_tokens import SecurityTokenRepository
from app.data.repositories.sessions import SessionRepository
from app.data.repositories.users import UserRepository
from app.domain.enums import SecurityTokenPurpose, UiLanguage, UserRole
from app.domain.exceptions import (
    AuthenticationError,
    ConflictError,
    RateLimitError,
    ServiceUnavailableError,
    ValidationError,
)
from app.domain.georgia_time import georgia_day
from app.domain.usernames import normalize_username
from app.domain.word_filter import ensure_clean
from app.email.sender import EmailMessage, EmailSender
from app.email.templates import password_reset_email, verification_email
from app.security.emails import normalize_email
from app.security.google_oauth import GoogleIdentity
from app.security.passwords import (
    DUMMY_PASSWORD_HASH,
    hash_password,
    needs_rehash,
    validate_password_strength,
    verify_password,
)
from app.security.tokens import generate_token, hash_token

logger = logging.getLogger(__name__)

# How long a new Google user has to pick a username and accept the Terms.
PENDING_SIGNUP_SECONDS = 15 * 60
SESSION_TOUCH_INTERVAL = timedelta(seconds=60)
GENERIC_LOGIN_FAILURE = "Invalid email or password."
GENERIC_REGISTER_CONFLICT = "Unable to create an account with that email."
INVALID_VERIFICATION_LINK = "This verification link is invalid or has expired."
INVALID_RESET_LINK = "This password-reset link is invalid or has expired."
RESET_REQUEST_ACCEPTED = "If an account exists for that email, we sent password-reset instructions."
LOGIN_LOCKED = "Too many failed login attempts. Please try again later."


def is_banned(user: User, now: datetime) -> bool:
    """True while a temporary ban set by an administrator is still running."""
    return user.banned_until is not None and user.banned_until > now


def _reject_if_banned(user: User, now: datetime) -> None:
    until = user.banned_until
    if until is not None and until > now:
        raise AuthenticationError(
            "This account is banned.",
            details={"reason": "account_banned", "banned_until": until.isoformat()},
        )


@dataclass(frozen=True, slots=True)
class SessionTokens:
    session_token: str
    csrf_token: str


@dataclass(frozen=True, slots=True)
class AuthenticatedSession:
    user: User
    session: UserSession
    # This request was the user's first of the day and wrote an activity row to commit.
    new_visit: bool = False


class AuthService:
    def __init__(self, session: Session, settings: Settings, mailer: EmailSender) -> None:
        self._session = session
        self._settings = settings
        self._mailer = mailer
        self._users = UserRepository(session)
        self._sessions = SessionRepository(session)
        self._security_tokens = SecurityTokenRepository(session)
        self._login_attempts = LoginAttemptRepository(session)

    def register(
        self,
        *,
        email: str,
        password: str,
        display_name: str,
        ui_language: UiLanguage = UiLanguage.EN,
        username: str | None = None,
        accept_terms: bool = False,
    ) -> User:
        cleaned_name = display_name.strip()
        if not cleaned_name or len(cleaned_name) > 100:
            raise ValidationError(
                "Display name must be between 1 and 100 characters.",
                details={"field": "display_name"},
            )
        ensure_clean(cleaned_name, field="display_name")
        validate_password_strength(password, min_length=self._settings.password_min_length)
        if not accept_terms:
            raise ValidationError(
                "Please accept the Terms of Service to create an account.",
                details={"field": "accept_terms", "reason": "terms_required"},
            )
        if username is not None and username.strip():
            chosen_username = normalize_username(username)
            if is_username_taken(self._session, chosen_username):
                raise ConflictError(
                    "That username is already taken.",
                    details={"field": "username", "reason": "username_taken"},
                )
        else:
            chosen_username = pick_free_username(self._session, cleaned_name, email)

        user = User(
            email=normalize_email(email),
            display_name=cleaned_name,
            username=chosen_username,
            terms_accepted_at=datetime.now(UTC),
            password_hash=hash_password(password),
            role=UserRole.USER.value,
            ui_language=ui_language.value,
            is_active=True,
        )
        try:
            self._users.add(user)
        except IntegrityError as exc:
            raise ConflictError(GENERIC_REGISTER_CONFLICT) from exc

        raw_token = generate_token()
        now = datetime.now(UTC)
        self._security_tokens.add(
            SecurityToken(
                user_id=user.id,
                purpose=SecurityTokenPurpose.VERIFY_EMAIL.value,
                token_hash=hash_token(raw_token),
                expires_at=now + timedelta(seconds=self._settings.security_token_ttl_seconds),
            )
        )
        self._session.flush()
        self._send_link_email(
            user,
            raw_token=raw_token,
            kind="verify",
        )
        return user

    def verify_email(self, raw_token: str) -> User:
        cleaned = raw_token.strip()
        if not cleaned:
            raise ValidationError(INVALID_VERIFICATION_LINK, details={"field": "token"})
        now = datetime.now(UTC)
        token = self._security_tokens.get_usable(
            cleaned,
            purpose=SecurityTokenPurpose.VERIFY_EMAIL,
            now=now,
        )
        if token is None:
            raise ValidationError(INVALID_VERIFICATION_LINK, details={"field": "token"})
        user = token.user
        if user.email_verified_at is None:
            self._users.mark_email_verified(user, when=now)
        self._security_tokens.mark_used(token, when=now)
        return user

    def request_password_reset(self, *, email: str) -> str:
        """Always return the same message (FR-AUTH-4). Send mail only when the account exists."""
        user = self._users.get_by_email(email)
        if user is not None and user.is_active:
            now = datetime.now(UTC)
            self._security_tokens.invalidate_unused_for_user(
                user.id,
                purpose=SecurityTokenPurpose.RESET_PASSWORD,
                when=now,
            )
            raw_token = generate_token()
            self._security_tokens.add(
                SecurityToken(
                    user_id=user.id,
                    purpose=SecurityTokenPurpose.RESET_PASSWORD.value,
                    token_hash=hash_token(raw_token),
                    expires_at=now + timedelta(seconds=self._settings.security_token_ttl_seconds),
                )
            )
            self._session.flush()
            try:
                self._send_link_email(user, raw_token=raw_token, kind="reset")
            except ServiceUnavailableError:
                # Do not reveal whether the account exists by failing differently.
                logger.warning("Password-reset email could not be sent for %s", user.email)
        return RESET_REQUEST_ACCEPTED

    def confirm_password_reset(self, *, raw_token: str, new_password: str) -> User:
        cleaned = raw_token.strip()
        if not cleaned:
            raise ValidationError(INVALID_RESET_LINK, details={"field": "token"})
        validate_password_strength(new_password, min_length=self._settings.password_min_length)
        now = datetime.now(UTC)
        token = self._security_tokens.get_usable(
            cleaned,
            purpose=SecurityTokenPurpose.RESET_PASSWORD,
            now=now,
        )
        if token is None:
            raise ValidationError(INVALID_RESET_LINK, details={"field": "token"})
        user = token.user
        self._users.set_password_hash(user, hash_password(new_password))
        self._security_tokens.mark_used(token, when=now)
        self._security_tokens.invalidate_unused_for_user(
            user.id,
            purpose=SecurityTokenPurpose.RESET_PASSWORD,
            when=now,
        )
        self._sessions.delete_all_for_user(user.id)
        return user

    def login(self, *, email: str, password: str) -> tuple[User, SessionTokens]:
        now = datetime.now(UTC)
        self._enforce_login_lockout(email, now=now)
        user = self._users.get_by_email(email)
        password_hash = user.password_hash if user is not None else DUMMY_PASSWORD_HASH
        password_ok = verify_password(password_hash, password)

        if user is None or not password_ok:
            self._login_attempts.add(email=email, succeeded=False, when=now)
            self._enforce_login_lockout(email, now=now)
            raise AuthenticationError(GENERIC_LOGIN_FAILURE)

        if not user.is_active:
            self._login_attempts.add(email=email, succeeded=False, when=now)
            raise AuthenticationError(GENERIC_LOGIN_FAILURE)

        # The password was right, so saying the account is banned reveals nothing new.
        _reject_if_banned(user, now)

        if user.email_verified_at is None:
            # Same message as a bad password so login is not an account/password oracle (SEC-08).
            self._login_attempts.add(email=email, succeeded=False, when=now)
            raise AuthenticationError(GENERIC_LOGIN_FAILURE)

        if needs_rehash(user.password_hash):
            user.password_hash = hash_password(password)

        self._login_attempts.add(email=email, succeeded=True, when=now)
        self._users.record_login(user, when=now)
        return user, self._create_session(user, now=now)

    # --- Google sign-in -------------------------------------------------------------------

    def google_sign_in(
        self, identity: GoogleIdentity, *, next_path: str
    ) -> tuple[User, SessionTokens] | str:
        """Sign in with Google.

        Returns a session for a known person: one already linked to this Google account, or
        one whose (Google-verified) email matches an account here, which gets linked. For a
        new person, returns the raw token of a pending sign-up; they still choose a username
        and accept the Terms before the account exists.
        """
        now = datetime.now(UTC)
        user = self._session.scalar(select(User).where(User.google_sub == identity.subject))
        if user is None:
            user = self._users.get_by_email(identity.email)
            if user is not None:
                if user.google_sub and user.google_sub != identity.subject:
                    raise AuthenticationError(
                        "This account is linked to a different Google account.",
                        details={"reason": "google_other_account"},
                    )
                user.google_sub = identity.subject
        if user is not None:
            if not user.is_active:
                raise AuthenticationError(
                    "This account is disabled.", details={"reason": "account_disabled"}
                )
            _reject_if_banned(user, now)
            if user.email_verified_at is None:
                user.email_verified_at = now  # Google has verified this address
            self._users.record_login(user, when=now)
            return user, self._create_session(user, now=now)

        self._session.execute(delete(PendingOAuthSignup).where(PendingOAuthSignup.expires_at < now))
        raw = generate_token()
        self._session.add(
            PendingOAuthSignup(
                token_hash=hash_token(raw),
                provider="google",
                subject=identity.subject,
                email=normalize_email(identity.email),
                display_name=identity.name or identity.email.split("@", 1)[0][:100],
                next_path=next_path,
                expires_at=now + timedelta(seconds=PENDING_SIGNUP_SECONDS),
            )
        )
        self._session.flush()
        return raw

    def google_pending(self, raw_token: str | None) -> PendingOAuthSignup:
        """The waiting Google sign-up that belongs to this browser."""
        pending = None
        if raw_token:
            pending = self._session.scalar(
                select(PendingOAuthSignup).where(
                    PendingOAuthSignup.token_hash == hash_token(raw_token),
                    PendingOAuthSignup.expires_at >= datetime.now(UTC),
                )
            )
        if pending is None:
            raise AuthenticationError(
                "Your Google sign-in expired. Please start again.",
                details={"reason": "google_expired"},
            )
        return pending

    def complete_google_signup(
        self,
        raw_token: str | None,
        *,
        username: str,
        accept_terms: bool,
        ui_language: UiLanguage,
    ) -> tuple[User, SessionTokens, str]:
        """Create the account for a pending Google sign-up; returns where to go next too."""
        pending = self.google_pending(raw_token)
        if not accept_terms:
            raise ValidationError(
                "Please accept the Terms of Service to create an account.",
                details={"field": "accept_terms", "reason": "terms_required"},
            )
        chosen = normalize_username(username)
        if is_username_taken(self._session, chosen):
            raise ConflictError(
                "That username is already taken.",
                details={"field": "username", "reason": "username_taken"},
            )
        taken_email = self._users.get_by_email(pending.email)
        taken_google = self._session.scalar(
            select(User.id).where(User.google_sub == pending.subject)
        )
        if taken_email is not None or taken_google is not None:
            # Someone finished this sign-up in another tab, or registered with the email.
            self._session.delete(pending)
            raise ConflictError(
                "An account with this email already exists. Please log in.",
                details={"reason": "email_taken"},
            )
        now = datetime.now(UTC)
        user = User(
            email=pending.email,
            display_name=pending.display_name,
            username=chosen,
            google_sub=pending.subject,
            # Nobody knows this password; "Forgot password" or Account can set a real one.
            password_hash=hash_password(generate_token()),
            has_password=False,
            role=UserRole.USER.value,
            ui_language=ui_language.value,
            is_active=True,
            email_verified_at=now,
            terms_accepted_at=now,
        )
        self._users.add(user)
        next_path = pending.next_path
        self._session.delete(pending)
        self._session.flush()
        self._users.record_login(user, when=now)
        return user, self._create_session(user, now=now), next_path

    def logout(self, user_session: UserSession) -> None:
        self._sessions.delete(user_session)

    def resolve_session(
        self, raw_session_token: str | None, *, background: bool = False
    ) -> AuthenticatedSession | None:
        """The valid session behind the cookie, or nothing.

        ``background`` marks requests an open page sends by itself: they keep the session alive
        but do not count as a day on which the student used GiLu.
        """
        if not raw_session_token:
            return None
        now = datetime.now(UTC)
        today = georgia_day(now)
        found = self._sessions.get_with_visit(raw_session_token, today)
        if found is None:
            return None
        user_session, visited_today = found
        if not self._session_is_valid(user_session, now=now):
            self._sessions.delete(user_session)
            return None
        if not user_session.user.is_active or is_banned(user_session.user, now):
            self._sessions.delete(user_session)
            return None
        absolute_deadline = user_session.created_at + timedelta(
            seconds=self._settings.session_absolute_timeout_seconds
        )
        # Slide the idle timeout forward at most once a minute: polling endpoints call this
        # every few seconds, and writing the session row each time buys nothing.
        if now - user_session.last_seen_at >= SESSION_TOUCH_INTERVAL:
            idle_expiry = now + timedelta(seconds=self._settings.session_idle_timeout_seconds)
            self._sessions.touch(
                user_session,
                when=now,
                expires_at=min(idle_expiry, absolute_deadline),
            )
        # Not tied to the update above: a background request may have made it a moment ago, and
        # the first real request of the day must still count.
        new_visit = not background and not visited_today
        if new_visit:
            record_visit(self._session, user_session.user_id, today)
        return AuthenticatedSession(
            user=user_session.user, session=user_session, new_visit=new_visit
        )

    def _enforce_login_lockout(self, email: str, *, now: datetime) -> None:
        since = now - timedelta(seconds=self._settings.login_lockout_seconds)
        failures = self._login_attempts.count_failures_since_last_success(email, since=since)
        if failures >= self._settings.login_max_failures:
            latest = self._login_attempts.latest_failure_at(email, since=since)
            retry_after = self._settings.login_lockout_seconds
            if latest is not None:
                elapsed = int((now - latest).total_seconds())
                retry_after = max(1, self._settings.login_lockout_seconds - elapsed)
            raise RateLimitError(LOGIN_LOCKED, details={"retry_after_seconds": retry_after})

    def _send_link_email(self, user: User, *, raw_token: str, kind: str) -> None:
        language = UiLanguage(user.ui_language)
        if kind == "verify":
            url = (
                f"{self._settings.app_origin.rstrip('/')}/verify-email.html?"
                f"{urlencode({'token': raw_token})}"
            )
            content = verification_email(
                language=language,
                display_name=user.display_name,
                verify_url=url,
                expires_hours=self._token_ttl_hours(),
            )
            failure = "We could not send the verification email. Please try again shortly."
        else:
            url = (
                f"{self._settings.app_origin.rstrip('/')}/reset-password.html?"
                f"{urlencode({'token': raw_token})}"
            )
            content = password_reset_email(
                language=language,
                display_name=user.display_name,
                reset_url=url,
                expires_hours=self._token_ttl_hours(),
            )
            failure = "We could not send the password-reset email. Please try again shortly."
        try:
            self._mailer.send(
                EmailMessage(
                    to_address=user.email,
                    subject=content.subject,
                    text_body=content.text_body,
                    html_body=content.html_body,
                )
            )
        except (OSError, smtplib.SMTPException) as exc:
            # Log the mail server's reply: it says why (e.g. a sender that may only mail its
            # own account). The exception type alone made a configuration problem look like
            # an outage.
            logger.warning(
                "Failed to send %s email to %s: %s %s",
                kind,
                user.email,
                type(exc).__name__,
                _smtp_reply(exc),
            )
            raise ServiceUnavailableError(failure, details={"reason": "email_send_failed"}) from exc

    def _token_ttl_hours(self) -> int:
        """Link lifetime for the email copy, rounded down to whole hours (at least one)."""
        return max(1, self._settings.security_token_ttl_seconds // 3600)

    def _create_session(self, user: User, *, now: datetime) -> SessionTokens:
        session_token = generate_token()
        csrf_token = generate_token()
        absolute_deadline = now + timedelta(seconds=self._settings.session_absolute_timeout_seconds)
        idle_expiry = now + timedelta(seconds=self._settings.session_idle_timeout_seconds)
        self._sessions.add(
            UserSession(
                user_id=user.id,
                token_hash=hash_token(session_token),
                csrf_token_hash=hash_token(csrf_token),
                last_seen_at=now,
                expires_at=min(idle_expiry, absolute_deadline),
            )
        )
        record_visit(self._session, user.id, georgia_day(now))
        return SessionTokens(session_token=session_token, csrf_token=csrf_token)

    def _session_is_valid(self, user_session: UserSession, *, now: datetime) -> bool:
        if user_session.expires_at <= now:
            return False
        absolute_deadline = user_session.created_at + timedelta(
            seconds=self._settings.session_absolute_timeout_seconds
        )
        return absolute_deadline > now


def _smtp_reply(exc: BaseException) -> str:
    """The server's code and message from an SMTP error, shortened for the log."""
    code = getattr(exc, "smtp_code", None)
    raw = getattr(exc, "smtp_error", None)
    if isinstance(raw, bytes):
        raw = raw.decode("utf-8", errors="replace")
    if code is None and raw is None:
        return str(exc)[:300]
    return f"({code}) {' '.join(str(raw or '').split())[:300]}"
