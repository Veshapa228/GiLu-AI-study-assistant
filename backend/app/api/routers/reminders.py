"""Study reminder setting, and the stop link in every reminder email."""

from __future__ import annotations

from fastapi import APIRouter, status

from app.api.dependencies import CurrentAuthDep, DbSessionDep
from app.application.reminders import ReminderService
from app.schemas.reminders import ReminderSettingIn, ReminderSettingOut, StopRemindersIn

router = APIRouter(prefix="/reminders", tags=["reminders"])


@router.get("")
def get_setting(auth: CurrentAuthDep, session: DbSessionDep) -> ReminderSettingOut:
    return ReminderSettingOut(enabled=ReminderService(session).get(auth.user.id))


@router.put("")
def save_setting(
    body: ReminderSettingIn, auth: CurrentAuthDep, session: DbSessionDep
) -> ReminderSettingOut:
    ReminderService(session).set(auth.user.id, enabled=body.enabled)
    session.commit()
    return ReminderSettingOut(enabled=body.enabled)


@router.post("/stop", status_code=status.HTTP_204_NO_CONTENT)
def stop_from_email(body: StopRemindersIn, session: DbSessionDep) -> None:
    """Works without signing in. POST only: mail scanners open every link in an email."""
    ReminderService(session).stop_by_token(body.token)
    session.commit()
