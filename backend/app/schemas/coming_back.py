"""Response bodies of the "Coming back" section on the admin page."""

from __future__ import annotations

import uuid
from datetime import date
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class CameBackOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    day: int
    first_day: int
    last_day: int
    returned: int
    eligible: int


class WeekActivityOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    start: date
    end: date
    active: int
    signed_up: int


class StudentOut(BaseModel):
    id: uuid.UUID
    display_name: str
    username: str
    signed_up: date
    active_days: int
    tests_finished: int
    last_active: date | None
    quiet_days: int
    status: Literal["slipping", "away", "active"]


class StudentPageOut(BaseModel):
    items: list[StudentOut]
    total: int
    limit: int
    offset: int


class ComingBackOut(BaseModel):
    first_day: date = Field(serialization_alias="from")
    last_day: date = Field(serialization_alias="to")
    today: date
    signed_up: int
    took_test: int
    active_today: int
    active_last_7_days: int
    came_back: list[CameBackOut]
    weeks: list[WeekActivityOut]
    students: StudentPageOut
