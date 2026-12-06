"""Email notifications via SMTP.

SMTP settings live in the `settings` table under key "smtp":
  {host, port, username, password_enc, from_addr, to_addrs, use_tls,
   notify_on_success, notify_on_failure}
"""

from __future__ import annotations

import logging
import smtplib
import threading
from email.message import EmailMessage

from sqlalchemy.orm import Session

from .models import JobRun, Setting
from .security import decrypt_secret

log = logging.getLogger("myborg.notify")


def get_smtp_settings(db: Session) -> dict | None:
    row = db.get(Setting, "smtp")
    return row.value if row else None


def send_email(settings: dict, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = settings.get("from_addr") or settings.get("username", "myborg@localhost")
    to_addrs = settings.get("to_addrs") or []
    if isinstance(to_addrs, str):
        to_addrs = [a.strip() for a in to_addrs.split(",") if a.strip()]
    if not to_addrs:
        return
    msg["To"] = ", ".join(to_addrs)
    msg.set_content(body)

    host = settings.get("host", "localhost")
    port = int(settings.get("port", 587))
    use_tls = settings.get("use_tls", True)

    if int(port) == 465:
        server: smtplib.SMTP = smtplib.SMTP_SSL(host, port, timeout=20)
    else:
        server = smtplib.SMTP(host, port, timeout=20)
    try:
        if use_tls and port != 465:
            server.starttls()
        if settings.get("username"):
            password = ""
            if settings.get("password_enc"):
                password = decrypt_secret(settings["password_enc"])
            server.login(settings["username"], password)
        server.send_message(msg)
    finally:
        server.quit()


def _send_async(settings: dict, subject: str, body: str) -> None:
    def worker() -> None:
        try:
            send_email(settings, subject, body)
        except Exception:  # noqa: BLE001
            log.exception("Failed to send notification email")

    threading.Thread(target=worker, daemon=True).start()


def notify_run_finished(db: Session, run: JobRun) -> None:
    settings = get_smtp_settings(db)
    if not settings:
        return
    failed = run.status in ("failed", "cancelled")
    warned = run.status == "warning"
    ok = run.status == "success"
    if failed or warned:
        if not settings.get("notify_on_failure", True):
            return
    elif ok:
        if not settings.get("notify_on_success", False):
            return
    else:
        return

    subject = f"[My Borg] {run.kind} {run.status}"
    if run.archive_name:
        subject += f" — {run.archive_name}"
    body_lines = [
        f"Run #{run.id} ({run.kind}) finished with status: {run.status}.",
        f"Started:  {run.started_at}",
        f"Finished: {run.finished_at}",
    ]
    if run.stats:
        body_lines.append(f"Stats: {run.stats}")
    if run.status != "success" and run.log:
        body_lines.append("\nLast log output:\n" + run.log[-2000:])
    _send_async(settings, subject, "\n".join(body_lines))
