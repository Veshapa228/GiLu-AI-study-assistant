"""Background worker process that processes uploaded documents (ADR 0004).

PowerShell, from the project root:
    $env:PYTHONPATH = "backend"; uv run python -m app.worker

In Docker Compose it runs as the ``worker`` service. Several workers can run at the same time:
jobs are claimed with ``FOR UPDATE SKIP LOCKED``, so each job is processed by one worker.
"""

from __future__ import annotations

import logging
import signal
import threading
from types import FrameType

from sqlalchemy.exc import SQLAlchemyError

from app.ai.embeddings import create_embedding_client
from app.application.notifications import NotificationService
from app.application.parent_report import ParentReportMailer
from app.application.processing import DocumentProcessor
from app.application.reminders import ReminderMailer
from app.application.retention import purge_expired_auth_rows
from app.config.logging import configure_logging
from app.config.settings import Settings, get_settings
from app.data.db import Database
from app.documents.storage import LocalFileStorage
from app.email.sender import SmtpEmailSender

logger = logging.getLogger(__name__)


def run_worker(settings: Settings, stop: threading.Event) -> None:
    """Process jobs until ``stop`` is set; wait between polls while the queue is empty."""
    database = Database(
        settings.database_url.get_secret_value(),
        connect_timeout_seconds=settings.database_connect_timeout_seconds,
        pool_size=1,
        max_overflow=0,
    )
    processor = DocumentProcessor(
        database.session_factory,
        settings,
        LocalFileStorage(settings.uploads_root),
        create_embedding_client(settings),
    )
    reminders = ReminderMailer(database.session_factory, settings, SmtpEmailSender(settings))
    parent_reports = ParentReportMailer(
        database.session_factory, settings, SmtpEmailSender(settings)
    )
    idle_cycles = 0
    logger.info("Worker started (environment: %s)", settings.app_env)
    try:
        while not stop.is_set():
            reminders.run_if_due(stop)  # also while documents keep the worker busy
            parent_reports.run_if_due(stop)
            try:
                processed = processor.process_next()
            except SQLAlchemyError as exc:
                # E.g. the database is restarting; keep running and try again after a pause.
                # Only the type is logged: driver messages can contain host details.
                logger.warning("Worker could not reach the database: %s", type(exc).__name__)
                processed = False
            except Exception:
                logger.exception("Worker iteration failed")
                processed = False
            if processed:
                idle_cycles = 0
            else:
                idle_cycles += 1
                # Purge expired notifications and sign-in records occasionally while idle.
                if idle_cycles % 20 == 0:
                    try:
                        with database.session_factory() as session:
                            deleted = NotificationService(session).purge_expired(
                                retention_days=settings.notification_retention_days
                            )
                            session.commit()
                        if deleted:
                            logger.info("Purged %d expired notifications", deleted)
                    except Exception:
                        logger.exception("Notification retention purge failed")
                    try:
                        with database.session_factory() as session:
                            purged = purge_expired_auth_rows(session)
                            session.commit()
                        if purged.total:
                            logger.info(
                                "Purged expired sign-in rows: %d sessions, %d links, "
                                "%d sign-in attempts, %d Google sign-ups",
                                purged.sessions,
                                purged.security_tokens,
                                purged.login_attempts,
                                purged.pending_signups,
                            )
                    except Exception:
                        logger.exception("Sign-in records retention purge failed")
                stop.wait(settings.worker_poll_interval_seconds)
    finally:
        database.dispose()
        logger.info("Worker stopped")


def main() -> None:
    settings = get_settings()
    configure_logging(settings.log_level, settings.log_format)
    stop = threading.Event()

    def request_stop(signal_number: int, _frame: FrameType | None) -> None:
        logger.info("Received %s; finishing the current job", signal.Signals(signal_number).name)
        stop.set()

    signal.signal(signal.SIGINT, request_stop)
    signal.signal(signal.SIGTERM, request_stop)
    run_worker(settings, stop)


if __name__ == "__main__":
    main()
