"""Weekly parent report request and response bodies."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, EmailStr, Field

Language = Literal["en", "ka"]


class ParentContactRequest(BaseModel):
    email: EmailStr
    language: Language = "ka"


class ParentContactOut(BaseModel):
    """The student's own view of the parent they invited."""

    status: Literal["none", "pending", "active", "stopped"]
    email: str | None = None
    language: Language | None = None
    invited_at: datetime | None = None
    last_report_at: datetime | None = None


class ReportSectionOut(BaseModel):
    title: str
    paragraphs: list[str]
    items: list[str]


class ReportPreviewOut(BaseModel):
    language: Language
    heading: str
    period: str
    sections: list[ReportSectionOut]


class ParentTokenRequest(BaseModel):
    token: str = Field(min_length=16, max_length=64, pattern=r"^[A-Za-z0-9_-]+$")


class ParentLinkOut(BaseModel):
    """What the page behind the email links shows, without signing in."""

    student_name: str
    status: Literal["pending", "active", "stopped"]
    language: Language
