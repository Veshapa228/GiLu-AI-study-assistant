"""Critical browser flows: auth gate, register/verify/login, logout (Phase 14)."""

from __future__ import annotations

import re
import uuid
from urllib.parse import urlparse

import pytest
from playwright.sync_api import Page, expect
from tests.e2e.conftest import PASSWORD, _token_from_email

from app.email.sender import MemoryEmailSender

pytestmark = [pytest.mark.e2e, pytest.mark.integration]


def test_signed_out_home_shows_the_landing_page(page: Page, e2e_base_url: str) -> None:
    page.goto(f"{e2e_base_url}/")
    expect(page).to_have_url(re.compile(r"/welcome\.html"))
    expect(page.locator('a[href="/register.html"]')).to_be_visible()


def test_protected_page_redirects_to_login(page: Page, e2e_base_url: str) -> None:
    page.goto(f"{e2e_base_url}/exams.html?subject=math")
    expect(page).to_have_url(re.compile(r"/login\.html\?next="))
    expect(page.locator("#login-form")).to_be_visible()


def test_register_verify_login_and_logout(
    page: Page, e2e_base_url: str, e2e_mailer: MemoryEmailSender
) -> None:
    email = f"e2e-{uuid.uuid4().hex[:10]}@example.com"
    display_name = "E2E Student"

    page.goto(f"{e2e_base_url}/register.html", wait_until="networkidle")
    page.locator("#register-email").fill(email)
    page.locator("#register-display-name").fill(display_name)
    page.locator("#register-username").fill(f"e2e_{uuid.uuid4().hex[:8]}")
    page.locator("#register-terms").check()
    page.locator("#register-password").fill(PASSWORD)
    page.locator("#register-language").select_option("en")
    with page.expect_response(re.compile(r"/api/v1/auth/register")) as register_wait:
        page.locator('#register-form button[type="submit"]').click()
    assert register_wait.value.ok
    expect(page.locator("#register-success")).to_be_visible()

    match = re.search(r"https?://\S+", e2e_mailer.messages[-1].text_body)
    assert match is not None
    link = match.group(0).rstrip(").,")
    parsed = urlparse(link)
    assert f"{parsed.scheme}://{parsed.netloc}" == e2e_base_url

    token = _token_from_email(e2e_mailer)
    page.goto(f"{e2e_base_url}/verify-email.html?token={token}")
    expect(page.locator("#verify-status")).to_contain_text(re.compile(r"verified", re.I))

    page.goto(f"{e2e_base_url}/login.html", wait_until="networkidle")
    page.locator("#login-email").fill(email)
    page.locator("#login-password").fill(PASSWORD)
    with page.expect_response(re.compile(r"/api/v1/auth/login")) as login_wait:
        page.locator('#login-form button[type="submit"]').click()
    assert login_wait.value.ok
    expect(page).to_have_url(re.compile(rf"{re.escape(e2e_base_url)}/?$"))
    expect(page.locator("#page-title")).to_be_visible()

    page.goto(f"{e2e_base_url}/settings.html", wait_until="networkidle")
    page.locator("#settings-logout").click()
    expect(page).to_have_url(re.compile(r"/login\.html"))


def test_login_rejects_unverified_account(
    page: Page, e2e_base_url: str, e2e_mailer: MemoryEmailSender
) -> None:
    email = f"unverified-{uuid.uuid4().hex[:10]}@example.com"
    page.goto(f"{e2e_base_url}/register.html", wait_until="networkidle")
    page.locator("#register-email").fill(email)
    page.locator("#register-display-name").fill("Unverified")
    page.locator("#register-username").fill(f"e2e_{uuid.uuid4().hex[:8]}")
    page.locator("#register-terms").check()
    page.locator("#register-password").fill(PASSWORD)
    with page.expect_response(re.compile(r"/api/v1/auth/register")) as register_wait:
        page.locator('#register-form button[type="submit"]').click()
    assert register_wait.value.ok
    expect(page.locator("#register-success")).to_be_visible()
    assert e2e_mailer.messages  # verification was sent

    page.goto(f"{e2e_base_url}/login.html", wait_until="networkidle")
    page.locator("#login-email").fill(email)
    page.locator("#login-password").fill(PASSWORD)
    page.locator('#login-form button[type="submit"]').click()
    expect(page.locator("#login-message")).to_be_visible()
    expect(page).to_have_url(re.compile(r"/login\.html"))
