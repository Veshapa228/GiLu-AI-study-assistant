"""Weekly parent report: consent, isolation, limits and sending."""

from __future__ import annotations

import re
import smtplib
import threading
import uuid
from collections.abc import Callable, Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlparse

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.application.parent_report import (
    INVITES_PER_ADDRESS,
    INVITES_PER_STUDENT,
    RETRY_AFTER,
    ParentReportMailer,
)
from app.config.settings import Settings
from app.data.models.engagement import ParentContact, UserActivityDay
from app.data.models.study import NationalExamAttempt
from app.data.models.user import User
from app.domain.georgia_time import GEORGIA
from app.email.sender import EmailMessage, MemoryEmailSender
from app.main import create_app
from tests.integration.test_documents_api import UserClient, _sign_in

pytestmark = pytest.mark.integration

ORIGIN = "http://127.0.0.1:8000"
URL = "/api/v1/parent-report"
PUBLIC = "/api/v1/public/parent-report"
SUNDAY = datetime(2026, 12, 20, 18, 0, tzinfo=GEORGIA)


@pytest.fixture
def app(migrated_database: str) -> FastAPI:
    return create_app(
        Settings(
            _env_file=None,
            app_env="test",
            database_url=migrated_database,
            app_origin=ORIGIN,
            embedding_provider="fake",
            chat_provider="fake",
            web_search_provider="fake",
        )
    )


@pytest.fixture(autouse=True)
def no_contacts(app: FastAPI) -> None:
    with app.state.database.session_factory() as session:
        session.execute(delete(ParentContact))
        session.commit()


@pytest.fixture
def user_a(app: FastAPI) -> Iterator[UserClient]:
    with UserClient(app) as client:
        _sign_in(client)
        yield client


@pytest.fixture
def user_b(app: FastAPI) -> Iterator[UserClient]:
    with UserClient(app) as client:
        _sign_in(client)
        yield client


@pytest.fixture
def parent(app: FastAPI) -> TestClient:
    """The parent's browser: not signed in."""
    return TestClient(app)


def outbox(app: FastAPI, address: str) -> list[EmailMessage]:
    mailer = app.state.mailer
    assert isinstance(mailer, MemoryEmailSender)
    return [m for m in mailer.messages if m.to_address == address]


def new_address() -> str:
    return f"parent-{uuid.uuid4().hex[:10]}@example.com"


def token_in(message: EmailMessage) -> str:
    match = re.search(r"https?://\S+", message.text_body)
    assert match is not None
    return parse_qs(urlparse(match.group(0)).query)["token"][0]


def invite(client: UserClient, app: FastAPI, address: str, language: str = "ka") -> str:
    response = client.put(URL, json={"email": address, "language": language})
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "pending"
    return token_in(outbox(app, address.strip().lower())[-1])


def press(parent: TestClient, action: str, token: str) -> dict[str, Any]:
    response = parent.post(f"{PUBLIC}/{action}", json={"token": token})
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def reason(response: Any) -> str:
    return str(response.json()["error"]["details"]["reason"])


def change(app: FastAPI, model: type[Any], user_id: uuid.UUID, **values: Any) -> None:
    key = model.user_id if model is ParentContact else model.id
    with app.state.database.session_factory() as session:
        row = session.scalar(select(model).where(key == user_id))
        for name, value in values.items():
            setattr(row, name, value)
        session.commit()


def contact(app: FastAPI, user_id: uuid.UUID) -> ParentContact:
    with app.state.database.session_factory() as session:
        row = session.scalar(select(ParentContact).where(ParentContact.user_id == user_id))
        assert isinstance(row, ParentContact)
        return row


def active_contact(app: FastAPI, client: UserClient, parent: TestClient) -> str:
    """A parent who agreed a few days before SUNDAY; returns the address."""
    address = new_address()
    press(parent, "confirm", invite(client, app, address, "en"))
    change(app, ParentContact, client.user_id, confirmed_at=SUNDAY - timedelta(days=5))
    return address


def reports(app: FastAPI, sender: Any = None) -> ParentReportMailer:
    return ParentReportMailer(
        app.state.database.session_factory, app.state.settings, sender or app.state.mailer
    )


def add_test(app: FastAPI, user_id: uuid.UUID, when: datetime, earned: int, **values: Any) -> None:
    question = {"number": "1", "points": 10, "kind": "open", "topic": "plane_geometry"}
    other = {"number": "2", "points": 10, "kind": "open", "topic": "functions"}
    with app.state.database.session_factory() as session:
        session.add(
            NationalExamAttempt(
                user_id=user_id,
                exam_id="2025-math-1",
                year=2025,
                subject="math",
                variant="1",
                kind="official",
                status="graded",
                questions=[question, other],
                answers={"1": "SECRET ANSWER"},
                results=[
                    {**question, "earned": earned, "feedback": "SECRET FEEDBACK"},
                    {**other, "earned": 10, "feedback": ""},
                ],
                score=earned + 10,
                max_score=20,
                submitted_at=when,
                created_at=when,
                **values,
            )
        )
        session.commit()


# ---- Consent ------------------------------------------------------------------------------------


def test_the_whole_flow(app: FastAPI, user_a: UserClient, parent: TestClient) -> None:
    assert user_a.get(URL).json()["status"] == "none"
    address = new_address()
    token = invite(user_a, app, f"  {address.upper()} ")
    assert len(outbox(app, address)) == 1
    assert reports(app).send_due(now=SUNDAY) == 0  # nothing before the parent agrees

    # Opening the link, as mail scanners do, changes nothing.
    shown = parent.get(PUBLIC, params={"token": token})
    assert shown.json() == {
        "student_name": user_a.get("/api/v1/auth/me").json()["user"]["display_name"],
        "status": "pending",
        "language": "ka",
    }
    assert parent.get(f"{PUBLIC}/confirm", params={"token": token}).status_code in {404, 405}
    assert parent.get(f"{PUBLIC}/stop", params={"token": token}).status_code in {404, 405}
    assert user_a.get(URL).json()["status"] == "pending"

    assert press(parent, "confirm", token)["status"] == "active"
    assert user_a.get(URL).json()["status"] == "active"
    assert reason(user_a.post(f"{URL}/resend")) == "parent_confirmed"

    change(app, ParentContact, user_a.user_id, confirmed_at=SUNDAY - timedelta(days=1))
    assert reports(app).send_due(now=SUNDAY) == 1
    report = outbox(app, address)[-1]
    assert token_in(report) == token

    assert press(parent, "stop", token)["status"] == "stopped"
    assert press(parent, "stop", token)["status"] == "stopped"
    # An old "confirm" link does not start the emails again.
    assert press(parent, "confirm", token)["status"] == "stopped"
    assert user_a.get(URL).json()["status"] == "stopped"
    assert reports(app).send_due(now=SUNDAY + timedelta(days=7)) == 0
    assert len(outbox(app, address)) == 2


def test_stopped_address_cannot_be_invited_from_any_account(
    app: FastAPI, user_a: UserClient, user_b: UserClient, parent: TestClient
) -> None:
    address = new_address()
    press(parent, "stop", invite(user_a, app, address))

    refused = user_b.put(URL, json={"email": address.upper(), "language": "en"})
    assert refused.status_code == 422
    assert reason(refused) == "parent_email_unavailable"
    assert user_b.get(URL).json()["status"] == "none"

    # The student may invite someone else or remove the parent, but the "no" stays.
    assert reason(user_a.post(f"{URL}/resend")) == "parent_stopped"
    assert reason(user_a.put(URL, json={"email": address})) == "parent_email_unavailable"
    assert user_a.get(URL).json()["status"] == "stopped"
    assert user_a.put(URL, json={"email": new_address()}).json()["status"] == "pending"
    assert user_a.delete(URL).status_code == 204
    assert reason(user_a.put(URL, json={"email": address})) == "parent_email_unavailable"
    assert len(outbox(app, address)) == 1


def test_changed_and_removed_addresses_get_nothing_more(
    app: FastAPI, user_a: UserClient, parent: TestClient
) -> None:
    first, second = active_contact(app, user_a, parent), new_address()
    old_token = contact(app, user_a.user_id).token

    invite(user_a, app, second)  # the new parent has to agree again
    assert parent.get(PUBLIC, params={"token": old_token}).status_code == 404
    assert parent.post(f"{PUBLIC}/confirm", json={"token": old_token}).status_code == 404
    assert reports(app).send_due(now=SUNDAY) == 0

    assert user_a.delete(URL).status_code == 204
    assert user_a.delete(URL).status_code == 204
    assert user_a.get(URL).json()["status"] == "none"
    assert len(outbox(app, first)) == 1
    assert len(outbox(app, second)) == 1


def test_changing_the_language_keeps_the_consent(
    app: FastAPI, user_a: UserClient, parent: TestClient
) -> None:
    address = active_contact(app, user_a, parent)
    saved = user_a.put(URL, json={"email": address, "language": "ka"}).json()
    assert (saved["status"], saved["language"]) == ("active", "ka")
    assert len(outbox(app, address)) == 1


def test_students_only_reach_their_own_parent(
    app: FastAPI, user_a: UserClient, user_b: UserClient, parent: TestClient
) -> None:
    active_contact(app, user_a, parent)
    add_test(app, user_a.user_id, datetime.now(UTC) - timedelta(hours=1), 4)

    assert user_b.get(URL).json() == {
        "status": "none",
        "email": None,
        "language": None,
        "invited_at": None,
        "last_report_at": None,
    }
    assert user_b.delete(URL).status_code == 204
    assert user_b.post(f"{URL}/resend").status_code == 404
    assert user_a.get(URL).json()["status"] == "active"
    assert "Plane geometry" in user_a.get(f"{URL}/preview").text
    assert "Plane geometry" not in user_b.get(f"{URL}/preview?language=en").text
    for path in (URL, f"{URL}/preview"):
        assert parent.get(path).status_code == 401
    assert parent.get(PUBLIC, params={"token": "x" * 43}).status_code == 404


def test_bad_addresses_are_refused(app: FastAPI, user_a: UserClient) -> None:
    own = user_a.get("/api/v1/auth/me").json()["user"]["email"]
    assert reason(user_a.put(URL, json={"email": own.upper()})) == "parent_own_email"
    for email in ("not-an-email", "a@example.com\nBcc: b@example.com", "a@example.com, b@x.com"):
        assert user_a.put(URL, json={"email": email}).status_code == 422
    assert user_a.get(URL).json()["status"] == "none"


def test_invitations_are_limited_per_student(app: FastAPI, user_a: UserClient) -> None:
    invite(user_a, app, new_address())
    assert user_a.post(f"{URL}/resend").status_code == 200  # a resend counts too
    for _ in range(INVITES_PER_STUDENT - 2):
        invite(user_a, app, new_address())
    limited = user_a.put(URL, json={"email": new_address()})
    assert limited.status_code == 429
    assert reason(limited) == "parent_invite_limit"
    assert user_a.post(f"{URL}/resend").status_code == 429


def test_invitations_are_limited_per_address(
    app: FastAPI, user_a: UserClient, user_b: UserClient
) -> None:
    address = new_address()
    invite(user_a, app, address)
    for _ in range(INVITES_PER_ADDRESS - 1):
        assert user_a.post(f"{URL}/resend").status_code == 200
    assert user_b.put(URL, json={"email": address}).status_code == 429


def test_a_failed_invitation_is_not_kept(app: FastAPI, user_a: UserClient) -> None:
    app.state.mailer = FailingSender(lambda _message: True)
    failed = user_a.put(URL, json={"email": new_address()})
    assert failed.status_code == 503
    assert user_a.get(URL).json()["status"] == "none"


# ---- Sending ------------------------------------------------------------------------------------


class FailingSender(MemoryEmailSender):
    def __init__(self, fails: Callable[[EmailMessage], bool]) -> None:
        super().__init__()
        self._fails = fails

    def send(self, message: EmailMessage) -> None:
        if self._fails(message):
            raise smtplib.SMTPServerDisconnected("down")
        super().send(message)


def test_report_content(app: FastAPI, user_a: UserClient, parent: TestClient) -> None:
    address = active_contact(app, user_a, parent)
    add_test(app, user_a.user_id, SUNDAY - timedelta(days=20), 2)
    add_test(app, user_a.user_id, SUNDAY - timedelta(days=2), 4)
    add_test(app, user_a.user_id, SUNDAY + timedelta(hours=1), 9)  # belongs to next week
    with app.state.database.session_factory() as session:
        session.execute(delete(UserActivityDay).where(UserActivityDay.user_id == user_a.user_id))
        for days_ago in (0, 2, 6, 7):
            day = (SUNDAY - timedelta(days=days_ago)).date()
            session.add(UserActivityDay(user_id=user_a.user_id, day=day))
        session.commit()

    assert reports(app).send_due(now=SUNDAY + timedelta(hours=3)) == 1
    text = outbox(app, address)[-1].text_body
    assert "on 3 of the last 7 days" in text
    assert text.count("national exam test:") == 1
    assert "70% of the points (14 out of 20)" in text
    assert "60% of the points in the previous test, 70% in the latest one" in text
    assert "Plane geometry (Mathematics): 14 of 20 points lost" in text
    assert "Functions and graphs" not in text  # no points lost there
    assert "SECRET" not in text


def test_a_topic_practice_test_is_not_compared_with_a_full_test(
    app: FastAPI, user_a: UserClient
) -> None:
    now = datetime.now(UTC)
    add_test(app, user_a.user_id, now - timedelta(days=1), 9)
    question = {"number": "1", "points": 10, "kind": "open", "topic": "plane_geometry"}
    with app.state.database.session_factory() as session:
        session.add(
            NationalExamAttempt(
                user_id=user_a.user_id,
                exam_id="2025-math-1",
                year=2025,
                subject="math",
                variant="1",
                kind="generated",
                status="graded",
                questions=[question],
                results=[{**question, "earned": 1}],
                score=1,
                max_score=10,
                submitted_at=now,
            )
        )
        session.commit()
    preview = user_a.get(f"{URL}/preview?language=en").json()
    assert "Compared with the previous test" not in [s["title"] for s in preview["sections"]]
    assert "practice test on one topic, Plane geometry: 10%" in str(preview)


def test_when_a_report_is_due(app: FastAPI, user_a: UserClient, parent: TestClient) -> None:
    address = active_contact(app, user_a, parent)
    mailer = reports(app)

    assert mailer.send_due(now=SUNDAY - timedelta(minutes=1)) == 0
    assert mailer.send_due(now=SUNDAY + timedelta(hours=25)) == 0  # too late for this week
    change(app, ParentContact, user_a.user_id, confirmed_at=SUNDAY + timedelta(minutes=5))
    assert mailer.send_due(now=SUNDAY + timedelta(hours=1)) == 0  # agreed after this slot
    change(app, ParentContact, user_a.user_id, confirmed_at=SUNDAY - timedelta(days=2))
    assert mailer.send_due(now=SUNDAY + timedelta(hours=23)) == 1  # the worker was down
    assert mailer.send_due(now=SUNDAY + timedelta(hours=23, minutes=1)) == 0
    assert mailer.send_due(now=SUNDAY + timedelta(days=7)) == 1
    assert len(outbox(app, address)) == 3


def test_banned_and_inactive_students_are_skipped(
    app: FastAPI, user_a: UserClient, parent: TestClient
) -> None:
    active_contact(app, user_a, parent)
    change(app, User, user_a.user_id, banned_until=SUNDAY + timedelta(days=1))
    assert reports(app).send_due(now=SUNDAY) == 0
    change(app, User, user_a.user_id, banned_until=None, is_active=False)
    assert reports(app).send_due(now=SUNDAY) == 0
    change(app, User, user_a.user_id, banned_until=SUNDAY - timedelta(days=1), is_active=True)
    assert reports(app).send_due(now=SUNDAY) == 1


def test_one_failure_does_not_block_the_others(
    app: FastAPI, user_a: UserClient, user_b: UserClient, parent: TestClient
) -> None:
    broken, fine = active_contact(app, user_a, parent), active_contact(app, user_b, parent)
    # The broken one comes first.
    change(app, ParentContact, user_a.user_id, confirmed_at=SUNDAY - timedelta(days=6))
    sender = FailingSender(lambda message: message.to_address == broken)

    assert reports(app, sender).send_due(now=SUNDAY) == 1
    assert [m.to_address for m in sender.messages] == [fine]
    row = contact(app, user_a.user_id)
    assert row.last_report_at is None
    assert row.retry_at == SUNDAY + RETRY_AFTER

    assert reports(app).send_due(now=SUNDAY + timedelta(minutes=59)) == 0
    assert reports(app).send_due(now=SUNDAY + RETRY_AFTER) == 1
    assert contact(app, user_a.user_id).retry_at is None


def test_two_workers_do_not_send_the_same_report(
    app: FastAPI, user_a: UserClient, parent: TestClient
) -> None:
    address = active_contact(app, user_a, parent)
    sending, release = threading.Event(), threading.Event()

    class SlowSender(MemoryEmailSender):
        def send(self, message: EmailMessage) -> None:
            sending.set()
            assert release.wait(10)
            super().send(message)

    slow, results = SlowSender(), []
    worker = threading.Thread(
        target=lambda: results.append(reports(app, slow).send_due(now=SUNDAY))
    )
    worker.start()
    try:
        assert sending.wait(10)
        other = MemoryEmailSender()
        # The first worker is in the middle of sending: the second skips the locked row.
        assert reports(app, other).send_due(now=SUNDAY) == 0
    finally:
        release.set()
        worker.join(10)
    assert results == [1]
    assert reports(app, other).send_due(now=SUNDAY) == 0
    assert [m.to_address for m in slow.messages] == [address]
    assert other.messages == []
