"""The days on which each student used GiLu, to see who keeps coming back.

One row per student and calendar day in Georgia. The session check of every signed-in request
records it, except for requests a page sends by itself: a tab left open on a desk is not a
student who came back.
"""

from __future__ import annotations

import re
import uuid
from datetime import date

from sqlalchemy import update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.data.models.engagement import StudyReminder, UserActivityDay

_ID = r"[0-9a-fA-F-]{36}"

# What open pages request on a timer, or because a timer brought something new. Opening any
# page also requests /auth/me, so a real visit always counts.
BACKGROUND_REQUESTS: tuple[tuple[str, str], ...] = (
    # Unread counters on every page (app-shell.js, notifications-panel.js)
    ("GET", r"/social/messages/unread-count"),
    ("GET", r"/notifications/unread-count"),
    # Pop-ups, chat windows and the Messages page (message-toasts.js, chat-dock.js, messages.js)
    ("GET", r"/social/messages/threads"),
    ("GET", rf"/social/messages/threads/{_ID}"),
    ("GET", rf"/social/messages/threads/{_ID}/messages"),
    ("POST", rf"/social/messages/threads/{_ID}/read"),
    ("GET", rf"/social/messages/{_ID}/attachment"),
    ("GET", rf"/profiles/{_ID}/avatar/{_ID}"),
    # An open competition room (competitions.js)
    ("GET", rf"/competitions/{_ID}"),
    # Documents being processed (subject.js, photo-study.js)
    ("GET", r"/documents"),
    ("GET", rf"/documents/{_ID}"),
)
_BACKGROUND = re.compile(
    "|".join(rf"{method} /api/v1{path}" for method, path in BACKGROUND_REQUESTS)
)


def is_background_request(method: str, path: str) -> bool:
    """True for requests pages repeat by themselves, without the student doing anything."""
    return _BACKGROUND.fullmatch(f"{method} {path}") is not None


def record_visit(session: Session, user_id: uuid.UUID, day: date) -> None:
    """Remember that the student used GiLu on this day; the caller commits.

    Coming back also answers any reminders sent so far, so the next ones may be sent again.
    """
    session.execute(
        insert(UserActivityDay).values(user_id=user_id, day=day).on_conflict_do_nothing()
    )
    session.execute(
        update(StudyReminder)
        .where(StudyReminder.user_id == user_id, StudyReminder.unanswered > 0)
        .values(unanswered=0)
        .execution_options(synchronize_session=False)
    )
