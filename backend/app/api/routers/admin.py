"""Administrator endpoints (FR-ADMIN-1, FR-ADMIN-2)."""

from __future__ import annotations

from datetime import date
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Query, status

from app.api.auth_http import user_response
from app.api.dependencies import AdminAuthDep, AdminServiceDep, DbSessionDep, StorageDep
from app.api.routers.messages import message_out, public_user
from app.application import coming_back
from app.application.messages import MessageModerationService
from app.data.repositories.users import UserFilter
from app.domain.enums import UserRole
from app.schemas.auth import (
    AdminBanRequest,
    AdminSetActiveRequest,
    AdminSetRoleRequest,
    AdminUsageResponse,
    AdminUserListResponse,
    UserResponse,
)
from app.schemas.coming_back import (
    CameBackOut,
    ComingBackOut,
    StudentOut,
    StudentPageOut,
    WeekActivityOut,
)
from app.schemas.social import MessageReportListOut, MessageReportOut, ResolveReportIn

router = APIRouter(prefix="/admin", tags=["admin"])


@router.get("/users", response_model=AdminUserListResponse)
def list_users(
    _auth: AdminAuthDep,
    admin_service: AdminServiceDep,
    limit: int = Query(default=20, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
    q: str | None = Query(default=None, max_length=100),
    user_filter: Annotated[UserFilter, Query(alias="filter")] = "all",
) -> AdminUserListResponse:
    items, total = admin_service.list_users(
        limit=limit, offset=offset, query=q, user_filter=user_filter
    )
    return AdminUserListResponse(
        items=[user_response(user) for user in items],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get("/usage", response_model=AdminUsageResponse)
def usage(_auth: AdminAuthDep, admin_service: AdminServiceDep) -> AdminUsageResponse:
    return AdminUsageResponse(**admin_service.usage_summary())


@router.get("/retention")
def retention(
    _auth: AdminAuthDep,
    session: DbSessionDep,
    first_day: Annotated[date | None, Query(alias="from")] = None,
    last_day: Annotated[date | None, Query(alias="to")] = None,
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> ComingBackOut:
    """Who signed up in this period and who came back, without any of their content."""
    report = coming_back.report(session, first_day=first_day, last_day=last_day)
    return ComingBackOut(
        first_day=report.first_day,
        last_day=report.last_day,
        today=report.today,
        signed_up=report.signed_up,
        took_test=report.took_test,
        active_today=report.active_today,
        active_last_7_days=report.active_last_7_days,
        came_back=[CameBackOut.model_validate(item) for item in report.came_back],
        weeks=[WeekActivityOut.model_validate(week) for week in report.weeks],
        students=StudentPageOut(
            items=[
                StudentOut(
                    id=student.id,
                    display_name=student.display_name,
                    username=student.username,
                    signed_up=student.signed_up,
                    active_days=len(student.days),
                    tests_finished=student.tests_finished,
                    last_active=student.last_active,
                    quiet_days=student.quiet_days(report.today),
                    status=student.status(report.today),
                )
                for student in report.students[offset : offset + limit]
            ],
            total=len(report.students),
            limit=limit,
            offset=offset,
        ),
    )


@router.patch("/users/{user_id}", response_model=UserResponse)
def set_active(
    user_id: UUID,
    body: AdminSetActiveRequest,
    auth: AdminAuthDep,
    admin_service: AdminServiceDep,
    session: DbSessionDep,
) -> UserResponse:
    user = admin_service.set_active(actor=auth.user, target_id=user_id, is_active=body.is_active)
    session.commit()
    return user_response(user)


@router.post("/users/{user_id}/ban", response_model=UserResponse)
def ban_user(
    user_id: UUID,
    body: AdminBanRequest,
    auth: AdminAuthDep,
    admin_service: AdminServiceDep,
    session: DbSessionDep,
) -> UserResponse:
    user = admin_service.ban(actor=auth.user, target_id=user_id, days=body.days)
    session.commit()
    return user_response(user)


@router.patch("/users/{user_id}/role", response_model=UserResponse)
def set_role(
    user_id: UUID,
    body: AdminSetRoleRequest,
    auth: AdminAuthDep,
    admin_service: AdminServiceDep,
    session: DbSessionDep,
) -> UserResponse:
    user = admin_service.set_role(
        actor=auth.user,
        target_id=user_id,
        role=UserRole(body.role),
    )
    session.commit()
    return user_response(user)


@router.delete("/users/{user_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_user(
    user_id: UUID,
    auth: AdminAuthDep,
    admin_service: AdminServiceDep,
    session: DbSessionDep,
    storage: StorageDep,
) -> None:
    admin_service.delete_user(actor=auth.user, target_id=user_id)
    session.commit()
    storage.delete_all_for_user(user_id)


@router.get("/message-reports", response_model=MessageReportListOut)
def list_message_reports(_auth: AdminAuthDep, session: DbSessionDep) -> MessageReportListOut:
    return MessageReportListOut(
        items=[
            MessageReportOut(
                id=item.report.id,
                message=message_out(item.message),
                sender=public_user(item.sender),
                reporter=public_user(item.reporter),
                reason=item.report.reason,
                report_count=item.report_count,
                created_at=item.report.created_at,
            )
            for item in MessageModerationService(session).open_reports()
        ]
    )


@router.post("/message-reports/{report_id}/resolve", status_code=status.HTTP_204_NO_CONTENT)
def resolve_message_report(
    report_id: UUID,
    body: ResolveReportIn,
    auth: AdminAuthDep,
    admin_service: AdminServiceDep,
    session: DbSessionDep,
    storage: StorageDep,
) -> None:
    moderation = MessageModerationService(session)
    if body.action == "delete_account":
        # Deleting the sender removes their messages, and with them every report about them.
        sender_id = moderation.sender_id(report_id)
        admin_service.delete_user(actor=auth.user, target_id=sender_id)
        session.commit()
        storage.delete_all_for_user(sender_id)
        return
    if body.action == "ban_sender":
        admin_service.ban(
            actor=auth.user, target_id=moderation.sender_id(report_id), days=body.ban_days
        )
        moderation.resolve(report_id, delete_message=True, resolution="banned")
    else:
        moderation.resolve(report_id, delete_message=body.action == "delete_message")
    session.commit()
