"""Days of use, reminder emails and the admin's "Coming back" numbers, on the real database."""

from __future__ import annotations

import threading
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select, update
from sqlalchemy.orm import Session

from app.application import auth as auth_module
from app.application.reminders import ReminderMailer, claim_next
from app.data.models.engagement import StudyReminder, UserActivityDay
from app.data.models.study import NationalExamAttempt
from app.data.models.user import User, UserSession
from app.domain.enums import UserRole
from app.domain.georgia_time import day_start, georgia_day
from app.email.sender import EmailMessage, MemoryEmailSender
from tests.integration.test_documents_api import UserClient
from tests.integration.test_social_api import _user
from tests.integration.test_social_api import app as app  # noqa: F401
from tests.integration.test_social_api import uploads_root as uploads_root  # noqa: F401

pytestmark = pytest.mark.integration

API = "/api/v1"
EVENING = datetime(2027, 3, 12, 14, 0, tzinfo=UTC)  # 18:00 in Georgia
TODAY = date(2027, 3, 12)


@pytest.fixture
def student(app: FastAPI) -> Iterator[UserClient]:  # noqa: F811
    yield from _user(app, "student")


@pytest.fixture
def other(app: FastAPI) -> Iterator[UserClient]:  # noqa: F811
    yield from _user(app, "other")


@pytest.fixture
def db(app: FastAPI) -> Iterator[Session]:  # noqa: F811
    """A session of its own; no reminders left over from other tests."""
    with app.state.database.session_factory() as session:
        session.execute(delete(StudyReminder))
        session.commit()
        yield session


def _days(db: Session, user_id: uuid.UUID) -> list[date]:
    db.rollback()  # see what the requests committed
    return sorted(db.scalars(select(UserActivityDay.day).where(UserActivityDay.user_id == user_id)))


def _forget_days(db: Session, user_id: uuid.UUID) -> None:
    db.execute(delete(UserActivityDay).where(UserActivityDay.user_id == user_id))
    db.commit()


# --- days of use -----------------------------------------------------------------------------


def test_a_fresh_login_counts(student: UserClient, db: Session) -> None:
    assert _days(db, student.user_id) == [georgia_day(datetime.now(UTC))]


def test_a_request_that_commits_nothing_counts_but_polling_does_not(
    student: UserClient, other: UserClient, db: Session
) -> None:
    _forget_days(db, student.user_id)
    db.execute(update(UserSession).values(last_seen_at=datetime.now(UTC) - timedelta(hours=9)))
    db.commit()

    # An open tab keeps the session alive (and updates it) without counting.
    for path in ("social/messages/unread-count", "notifications/unread-count"):
        assert student.get(f"{API}/{path}").status_code == 200
    assert _days(db, student.user_id) == []

    # The first real request counts although the session was updated a moment ago.
    assert student.get(f"{API}/subjects").status_code == 200
    assert _days(db, student.user_id) == [georgia_day(datetime.now(UTC))]
    assert student.get(f"{API}/subjects").status_code == 200
    assert len(_days(db, student.user_id)) == 1


def test_a_new_day_starts_at_midnight_in_georgia(
    student: UserClient, db: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    _forget_days(db, student.user_id)
    tomorrow = datetime.now(UTC).date() + timedelta(days=1)

    class Clock(datetime):
        moment = datetime.now(UTC)

        @classmethod
        def now(cls, tz: Any = None) -> Any:
            return cls.moment

    monkeypatch.setattr(auth_module, "datetime", Clock)
    # 23:59 and 00:00 in Georgia: the same day in UTC.
    for hour, minute in ((19, 59), (20, 0)):
        Clock.moment = datetime(
            tomorrow.year, tomorrow.month, tomorrow.day, hour, minute, tzinfo=UTC
        )
        assert student.get(f"{API}/auth/me").status_code == 200

    assert _days(db, student.user_id) == [tomorrow, tomorrow + timedelta(days=1)]


def test_an_invalid_session_records_nothing(app: FastAPI, db: Session) -> None:  # noqa: F811
    before = db.scalars(select(UserActivityDay.user_id)).all()
    with TestClient(app) as client:
        assert client.get(f"{API}/auth/me").status_code == 401
    db.rollback()
    assert db.scalars(select(UserActivityDay.user_id)).all() == before


# --- the student's choice ----------------------------------------------------------------------


def test_setting_starts_unasked_and_belongs_to_one_student(
    student: UserClient, other: UserClient, db: Session
) -> None:
    assert student.get(f"{API}/reminders").json() == {"enabled": None}
    assert student.put(f"{API}/reminders", json={"enabled": True}).json() == {"enabled": True}
    assert student.get(f"{API}/reminders").json() == {"enabled": True}
    assert other.get(f"{API}/reminders").json() == {"enabled": None}
    assert other.put(f"{API}/reminders", json={"enabled": False}).status_code == 200
    assert student.get(f"{API}/reminders").json() == {"enabled": True}
    assert student.put(f"{API}/reminders", json={"enabled": None}).status_code == 422


def test_setting_needs_a_login(app: FastAPI) -> None:  # noqa: F811
    with TestClient(app) as client:
        assert client.get(f"{API}/reminders").status_code == 401
        assert client.put(f"{API}/reminders", json={"enabled": True}).status_code == 401


def test_stop_link_works_signed_out_and_only_with_the_button(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    other: UserClient,
    db: Session,
) -> None:
    for client in (student, other):
        client.put(f"{API}/reminders", json={"enabled": True})
    token = db.scalars(
        select(StudyReminder.token).where(StudyReminder.user_id == student.user_id)
    ).one()
    with TestClient(app) as anonymous:
        # A mail scanner opening the link, and even the API address, changes nothing.
        assert anonymous.get(f"/reminders.html?token={token}&lang=ka").status_code == 200
        assert anonymous.get(f"{API}/reminders/stop?token={token}").status_code in (404, 405)
        assert student.get(f"{API}/reminders").json() == {"enabled": True}

        for _ in range(2):
            response = anonymous.post(f"{API}/reminders/stop", json={"token": token})
            assert response.status_code == 204
        assert anonymous.post(f"{API}/reminders/stop", json={"token": "x" * 43}).status_code == 404
    assert student.get(f"{API}/reminders").json() == {"enabled": False}
    assert other.get(f"{API}/reminders").json() == {"enabled": True}


# --- when a reminder is due --------------------------------------------------------------------


def _quiet(db: Session, client: UserClient, *, last_visit: date | None, **row: Any) -> None:
    """A student who signed up long ago, said yes and was last here on ``last_visit``."""
    _forget_days(db, client.user_id)
    user = db.get_one(User, client.user_id)
    user.created_at = EVENING - timedelta(days=60)
    if last_visit is not None:
        db.add(UserActivityDay(user_id=user.id, day=last_visit))
    db.add(StudyReminder(**{"user_id": user.id, "enabled": True, "token": uuid.uuid4().hex, **row}))
    db.commit()


def _mailer(app: FastAPI, sender: Any = None) -> tuple[ReminderMailer, MemoryEmailSender]:  # noqa: F811
    memory = MemoryEmailSender()
    return (
        ReminderMailer(app.state.database.session_factory, app.state.settings, sender or memory),
        memory,
    )


def _row(db: Session, client: UserClient) -> StudyReminder:
    db.rollback()
    db.expire_all()
    return db.get_one(StudyReminder, client.user_id)


@pytest.mark.parametrize(
    ("quiet_days", "sent"),
    # Last here on Monday the 8th; Tuesday, Wednesday and Thursday are 3 full days.
    [(0, 0), (1, 0), (3, 0), (4, 1), (30, 1)],
)
def test_three_full_days_without_a_visit(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    db: Session,
    quiet_days: int,
    sent: int,
) -> None:
    _quiet(db, student, last_visit=TODAY - timedelta(days=quiet_days))
    assert _mailer(app)[0].send_due(now=EVENING) == sent


def test_nobody_who_was_not_asked_or_said_no(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    other: UserClient,
    db: Session,
) -> None:
    _quiet(db, student, last_visit=None, enabled=False)
    _forget_days(db, other.user_id)
    db.get_one(User, other.user_id).created_at = EVENING - timedelta(days=60)
    db.commit()
    assert _mailer(app)[0].send_due(now=EVENING) == 0


@pytest.mark.parametrize(
    "change",
    [
        {"is_active": False},
        {"email_verified_at": None},
        {"banned_until": EVENING + timedelta(days=1)},
        {"created_at": day_start(TODAY - timedelta(days=3))},
    ],
)
def test_accounts_that_get_nothing(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    db: Session,
    change: dict[str, Any],
) -> None:
    _quiet(db, student, last_visit=None)
    for name, value in change.items():
        setattr(db.get_one(User, student.user_id), name, value)
    db.commit()
    assert _mailer(app)[0].send_due(now=EVENING) == 0


def test_only_in_the_evening(app: FastAPI, student: UserClient, db: Session) -> None:  # noqa: F811
    _quiet(db, student, last_visit=None)
    mailer, memory = _mailer(app)
    for hour, minute in ((12, 59), (16, 0)):
        assert mailer.send_due(now=EVENING.replace(hour=hour, minute=minute)) == 0
    assert mailer.send_due(now=EVENING.replace(hour=13)) == 1
    assert len(memory.messages) == 1


def test_spacing_stop_after_three_and_start_again_after_a_visit(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    db: Session,
) -> None:
    _quiet(db, student, last_visit=None)
    mailer, memory = _mailer(app)
    sent_on = [day for day in range(30) if mailer.send_due(now=EVENING + timedelta(days=day)) == 1]
    assert sent_on == [0, 3, 6]
    assert mailer.send_due(now=EVENING + timedelta(days=9) - timedelta(minutes=1)) == 0
    assert _row(db, student).unanswered == 3

    # Any real request answers them (the test student was last here "today" in real time).
    assert student.get(f"{API}/subjects").status_code == 200
    assert _row(db, student).unanswered == 0
    assert mailer.send_due(now=EVENING + timedelta(days=30)) == 1
    assert len(memory.messages) == 4


def test_a_failure_waits_an_hour_and_does_not_block_others(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    other: UserClient,
    db: Session,
) -> None:
    earlier = EVENING - timedelta(days=10)
    _quiet(db, student, last_visit=None, last_sent_at=earlier, unanswered=1)
    _quiet(db, other, last_visit=None, last_sent_at=earlier + timedelta(days=1))
    broken = db.get_one(User, student.user_id).email
    delivered: list[str] = []

    class OneBadAddress:
        def send(self, message: EmailMessage) -> None:
            if message.to_address == broken:
                raise OSError("mailbox unavailable")
            delivered.append(message.to_address)

    assert _mailer(app, OneBadAddress())[0].send_due(now=EVENING) == 1
    assert delivered == [db.get_one(User, other.user_id).email]
    row = _row(db, student)
    assert (row.last_sent_at, row.unanswered) == (earlier, 1)
    assert row.retry_at == EVENING + timedelta(hours=1)

    mailer, memory = _mailer(app)
    assert mailer.send_due(now=EVENING + timedelta(minutes=59)) == 0
    assert mailer.send_due(now=EVENING + timedelta(minutes=60)) == 1
    assert [m.to_address for m in memory.messages] == [broken]


def test_two_workers_do_not_send_twice(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    db: Session,
) -> None:
    _quiet(db, student, last_visit=None)
    factory = app.state.database.session_factory
    with factory() as first, factory() as second:
        assert claim_next(first, EVENING) is not None
        # The row is locked, not sent yet: the second worker skips it instead of waiting.
        assert claim_next(second, EVENING) is None
        first.commit()
        assert claim_next(second, EVENING) is None

    _row(db, student).last_sent_at = None
    db.commit()
    memory = MemoryEmailSender()
    start = threading.Barrier(4)

    def work() -> None:
        start.wait()
        _mailer(app, memory)[0].send_due(now=EVENING)

    threads = [threading.Thread(target=work) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert len(memory.messages) == 1


def _attempt(client: UserClient, **values: Any) -> NationalExamAttempt:
    return NationalExamAttempt(
        **{
            "user_id": client.user_id,
            "exam_id": "2026-math-1",
            "year": 2026,
            "subject": "math",
            "variant": "1",
            "kind": "generated",
            "status": "graded",
            "questions": [
                {"number": "1", "points": 2, "kind": "open", "topic": "functions"},
                {"number": "2", "points": 5, "kind": "open", "topic": "plane_geometry"},
            ],
            "results": [
                {"number": "1", "points": 2, "earned": 1},
                {"number": "2", "points": 5, "earned": 0},
            ],
            "score": 1,
            "max_score": 7,
            **values,
        }
    )


def test_the_email_uses_what_is_known_about_the_student(
    app: FastAPI,  # noqa: F811
    student: UserClient,
    db: Session,
) -> None:
    _quiet(db, student, last_visit=None)
    user = db.get_one(User, student.user_id)
    user.display_name = "<b>Nino</b>"
    db.commit()
    mailer, memory = _mailer(app)

    def send(days: int) -> EmailMessage:
        _row(db, student).unanswered = 0
        db.commit()
        assert mailer.send_due(now=EVENING + timedelta(days=days)) == 1
        return memory.messages[-1]

    plain = send(0)
    assert plain.to_address == user.email
    assert "/exams.html\n" in plain.text_body

    db.add(_attempt(student))
    db.commit()
    weak = send(3)
    assert "Plane geometry" in weak.subject
    assert "/exams.html?subject=math\n" in weak.text_body

    unfinished_id = uuid.uuid4()
    db.add(_attempt(student, id=unfinished_id, status="in_progress", results=None, score=None))
    db.get_one(User, student.user_id).ui_language = "ka"
    db.commit()
    unfinished = send(6)
    assert unfinished.subject == "დაუმთავრებელი ტესტი: მათემატიკა 2026, ტესტი 1"
    assert f"/national-exam.html?attempt={unfinished_id}\n" in unfinished.text_body
    token = _row(db, student).token
    assert f"/reminders.html?token={token}&lang=ka\n" in unfinished.text_body
    assert unfinished.html_body is not None
    assert "<b>Nino</b>" not in unfinished.html_body


# --- the admin page ----------------------------------------------------------------------------


@pytest.fixture
def admin(app: FastAPI, db: Session) -> Iterator[UserClient]:  # noqa: F811
    for client in _user(app, "admin"):
        db.get_one(User, client.user_id).role = UserRole.ADMIN.value
        db.commit()
        yield client


def test_coming_back_is_for_administrators(
    app: FastAPI,  # noqa: F811
    student: UserClient,
) -> None:
    assert student.get(f"{API}/admin/retention").status_code == 403
    with TestClient(app) as anonymous:
        assert anonymous.get(f"{API}/admin/retention").status_code == 401


def test_coming_back_numbers(
    admin: UserClient, student: UserClient, other: UserClient, db: Session
) -> None:
    today = georgia_day(datetime.now(UTC))
    signed_up = date(2020, 2, 10)  # a period of its own, away from the other tests' accounts
    # 00:30 in Georgia, still the day before in UTC.
    moment = day_start(signed_up) + timedelta(minutes=30)
    for client in (admin, student, other):
        db.get_one(User, client.user_id).created_at = moment
        _forget_days(db, client.user_id)
    for days in (0, 1, 8):
        db.add(UserActivityDay(user_id=student.user_id, day=signed_up + timedelta(days=days)))
    db.add(UserActivityDay(user_id=student.user_id, day=today))
    db.add_all([_attempt(student), _attempt(student, status="in_progress")])
    db.commit()

    url = f"{API}/admin/retention?from={signed_up}&to={signed_up}"
    response = admin.get(url)
    assert response.status_code == 200, response.text
    data = response.json()

    assert (data["from"], data["to"]) == (str(signed_up), str(signed_up))
    assert data["signed_up"] == 2  # not the administrator
    assert data["took_test"] == 1
    assert data["active_today"] == data["active_last_7_days"] == 1
    assert [(c["day"], c["returned"], c["eligible"]) for c in data["came_back"]] == [
        (1, 1, 2),
        (7, 1, 2),
        (14, 0, 2),
    ]
    assert data["weeks"][0]["active"] == 1 and data["weeks"][0]["signed_up"] == 2
    away, active = data["students"]["items"]
    assert away["id"] == str(other.user_id) and away["last_active"] is None
    assert (active["active_days"], active["tests_finished"]) == (4, 1)
    assert active["last_active"] == str(today) and active["status"] == "active"
    # Names and sign-up data only.
    assert set(active) == {
        "id",
        "display_name",
        "username",
        "signed_up",
        "active_days",
        "tests_finished",
        "last_active",
        "quiet_days",
        "status",
    }

    page = admin.get(f"{url}&limit=1&offset=1").json()["students"]
    assert (page["total"], [s["id"] for s in page["items"]]) == (2, [active["id"]])
    earlier = signed_up - timedelta(days=1)
    assert admin.get(f"{API}/admin/retention?from={earlier}&to={earlier}").json()["signed_up"] == 0


def test_coming_back_period(admin: UserClient) -> None:
    today = georgia_day(datetime.now(UTC))
    data = admin.get(f"{API}/admin/retention").json()
    assert (data["from"], data["to"]) == (str(today - timedelta(days=59)), str(today))
    for query in (
        "from=2026-05-02&to=2026-05-01",
        "from=2020-01-01&to=2026-01-01",
        "from=0001-01-01&to=0001-01-02",
        "to=9999-12-31",
        "from=soon",
    ):
        assert admin.get(f"{API}/admin/retention?{query}").status_code == 422, query
