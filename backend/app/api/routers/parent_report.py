"""Weekly report to a parent: the student's settings and the links in the parent's emails."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated

from fastapi import APIRouter, Depends, Query, Request, status

from app.api.dependencies import CurrentAuthDep, DbSessionDep, MailerDep, SettingsDep
from app.application.parent_report import (
    ParentReportService,
    build_weekly_report,
    contact_status,
)
from app.data.models.engagement import ParentContact
from app.data.models.user import User
from app.domain.enums import UiLanguage
from app.email.parent_report import report_content
from app.schemas.parent_report import (
    Language,
    ParentContactOut,
    ParentContactRequest,
    ParentLinkOut,
    ParentTokenRequest,
    ReportPreviewOut,
    ReportSectionOut,
)

router = APIRouter(prefix="/parent-report", tags=["parent report"])
# For the parent, who has no account. The token in the email is the only key.
public_router = APIRouter(prefix="/public/parent-report", tags=["public"])


def _service(
    request: Request, session: DbSessionDep, settings: SettingsDep, mailer: MailerDep
) -> ParentReportService:
    return ParentReportService(session, settings, mailer, request.app.state.rate_limiter)


ServiceDep = Annotated[ParentReportService, Depends(_service)]


def _contact_out(contact: ParentContact | None) -> ParentContactOut:
    if contact is None:
        return ParentContactOut(status="none")
    return ParentContactOut(
        status=contact_status(contact),
        email=contact.email,
        language=UiLanguage(contact.language).value,
        invited_at=contact.invited_at,
        last_report_at=contact.last_report_at,
    )


@router.get("")
def get_parent(auth: CurrentAuthDep, service: ServiceDep) -> ParentContactOut:
    return _contact_out(service.get(auth.user.id))


@router.put("")
def save_parent(
    body: ParentContactRequest, auth: CurrentAuthDep, service: ServiceDep, session: DbSessionDep
) -> ParentContactOut:
    """Invite a parent, or change the address (a new invitation) or the language."""
    contact = service.save(auth.user, email=str(body.email), language=UiLanguage(body.language))
    session.commit()
    return _contact_out(contact)


@router.post("/resend")
def resend_invitation(
    auth: CurrentAuthDep, service: ServiceDep, session: DbSessionDep
) -> ParentContactOut:
    contact = service.resend(auth.user)
    session.commit()
    return _contact_out(contact)


@router.delete("", status_code=status.HTTP_204_NO_CONTENT)
def remove_parent(auth: CurrentAuthDep, service: ServiceDep, session: DbSessionDep) -> None:
    service.remove(auth.user.id)
    session.commit()


@router.get("/preview")
def preview_report(
    auth: CurrentAuthDep,
    service: ServiceDep,
    session: DbSessionDep,
    settings: SettingsDep,
    language: Language | None = None,
) -> ReportPreviewOut:
    """The report as it would be right now, with the student's own data."""
    contact = service.get(auth.user.id)
    chosen = UiLanguage(language or (contact.language if contact else UiLanguage.KA.value))
    report = build_weekly_report(session, settings, auth.user, end=datetime.now(UTC))
    content = report_content(report, chosen)
    return ReportPreviewOut(
        language=chosen.value,
        heading=content.heading,
        period=content.period,
        sections=[
            ReportSectionOut(
                title=section.title,
                paragraphs=list(section.paragraphs),
                items=list(section.items),
            )
            for section in content.sections
        ],
    )


def _link_out(found: tuple[ParentContact, User]) -> ParentLinkOut:
    contact, user = found
    return ParentLinkOut(
        student_name=user.display_name,
        status=contact_status(contact),
        language=UiLanguage(contact.language).value,
    )


@public_router.get("")
def show_link(
    service: ServiceDep,
    # In the query, not the path: request logs keep paths but not queries.
    token: Annotated[str, Query(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")],
) -> ParentLinkOut:
    """What the page shows before the parent presses a button. Changes nothing."""
    return _link_out(service.by_token(token))


@public_router.post("/confirm")
def confirm_reports(
    body: ParentTokenRequest, service: ServiceDep, session: DbSessionDep
) -> ParentLinkOut:
    found = service.confirm(body.token)
    session.commit()
    return _link_out(found)


@public_router.post("/stop")
def stop_reports(
    body: ParentTokenRequest, service: ServiceDep, session: DbSessionDep
) -> ParentLinkOut:
    found = service.stop(body.token)
    session.commit()
    return _link_out(found)
