"""Study reminder request and response bodies."""

from __future__ import annotations

from pydantic import BaseModel, Field, StrictBool


class ReminderSettingOut(BaseModel):
    # None: the student was not asked yet.
    enabled: bool | None


class ReminderSettingIn(BaseModel):
    enabled: StrictBool


class StopRemindersIn(BaseModel):
    token: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")
