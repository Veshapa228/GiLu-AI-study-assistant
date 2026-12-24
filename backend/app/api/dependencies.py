"""Reusable FastAPI dependencies.

Route handlers declare what they need (e.g. ``session: DbSessionDep``) and FastAPI provides it.
Tests replace dependencies through ``app.dependency_overrides``.
"""

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.orm import Session

from app.application.account import AccountService
from app.application.activity import is_background_request
from app.application.admin import AdminService, require_admin
from app.application.auth import AuthenticatedSession, AuthService
from app.application.documents import DocumentService
from app.application.subjects import SubjectService
from app.config.settings import Settings
from app.data.db import Database
from app.data.models.user import User, UserSession
from app.documents.storage import FileStorage
from app.domain.exceptions import AuthenticationError
from app.email.sender import EmailSender
from app.security.cookies import session_cookie_name
from app.security.csrf import validate_csrf, validate_origin


def get_database(request: Request) -> Database:
    """Return the application's ``Database`` created in ``create_app``."""
    database: Database = request.app.state.database
    return database


DatabaseDep = Annotated[Database, Depends(get_database)]


def get_settings_dep(request: Request) -> Settings:
    settings: Settings = request.app.state.settings
    return settings


SettingsDep = Annotated[Settings, Depends(get_settings_dep)]


def get_db_session(database: DatabaseDep) -> Iterator[Session]:
    """Provide one database session per request and always close it afterwards.

    The route handler must call ``session.commit()`` after successful writes. Uncommitted
    changes are rolled back when the session closes.
    """
    with database.session_factory() as session:
        yield session


DbSessionDep = Annotated[Session, Depends(get_db_session)]


def get_mailer(request: Request) -> EmailSender:
    mailer: EmailSender = request.app.state.mailer
    return mailer


MailerDep = Annotated[EmailSender, Depends(get_mailer)]


def get_auth_service(
    session: DbSessionDep,
    settings: SettingsDep,
    mailer: MailerDep,
) -> AuthService:
    return AuthService(session, settings, mailer)


AuthServiceDep = Annotated[AuthService, Depends(get_auth_service)]


def get_account_service(session: DbSessionDep, settings: SettingsDep) -> AccountService:
    return AccountService(session, settings)


AccountServiceDep = Annotated[AccountService, Depends(get_account_service)]


def get_admin_service(session: DbSessionDep) -> AdminService:
    return AdminService(session)


AdminServiceDep = Annotated[AdminService, Depends(get_admin_service)]


def get_storage(request: Request) -> FileStorage:
    storage: FileStorage = request.app.state.storage
    return storage


StorageDep = Annotated[FileStorage, Depends(get_storage)]


def get_subject_service(session: DbSessionDep) -> SubjectService:
    return SubjectService(session)


SubjectServiceDep = Annotated[SubjectService, Depends(get_subject_service)]


def get_document_service(
    session: DbSessionDep,
    settings: SettingsDep,
    storage: StorageDep,
) -> DocumentService:
    return DocumentService(session, settings, storage)


DocumentServiceDep = Annotated[DocumentService, Depends(get_document_service)]


@dataclass(frozen=True, slots=True)
class RequestAuth:
    """Authenticated user and session for the current request."""

    user: User
    session: UserSession


def get_optional_auth(
    request: Request,
    session: DbSessionDep,
    auth_service: AuthServiceDep,
    settings: SettingsDep,
) -> AuthenticatedSession | None:
    raw = request.cookies.get(session_cookie_name(settings))
    auth = auth_service.resolve_session(
        raw, background=is_background_request(request.method, request.url.path)
    )
    if session.dirty or session.deleted or (auth is not None and auth.new_visit):
        # Persist the idle-timeout slide, the day's first visit, or the removal of an expired
        # session, also when the endpoint itself commits nothing.
        session.commit()
    return auth


OptionalAuthDep = Annotated[AuthenticatedSession | None, Depends(get_optional_auth)]


def get_required_auth(
    request: Request,
    auth: OptionalAuthDep,
    settings: SettingsDep,
) -> RequestAuth:
    if auth is None:
        raise AuthenticationError("Authentication required.")
    validate_origin(request, settings)
    validate_csrf(request, auth.session)
    return RequestAuth(user=auth.user, session=auth.session)


CurrentAuthDep = Annotated[RequestAuth, Depends(get_required_auth)]


def get_admin_auth(auth: CurrentAuthDep) -> RequestAuth:
    require_admin(auth.user)
    return auth


AdminAuthDep = Annotated[RequestAuth, Depends(get_admin_auth)]
