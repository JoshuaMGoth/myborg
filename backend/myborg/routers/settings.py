"""Settings: SMTP configuration, app SSH public key, audit log."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import AuditLog, Setting, User
from ..notify import send_email
from ..security import current_user, encrypt_secret
from ..sshconn import ensure_app_key

router = APIRouter(prefix="/api/settings", tags=["settings"], dependencies=[Depends(current_user)])


class SmtpIn(BaseModel):
    host: str = Field(min_length=1)
    port: int = Field(default=587, ge=1, le=65535)
    username: str = ""
    password: str | None = None  # None = keep existing
    from_addr: str = ""
    to_addrs: str = ""
    use_tls: bool = True
    notify_on_success: bool = False
    notify_on_failure: bool = True


def _smtp_public(value: dict) -> dict:
    return {k: v for k, v in value.items() if k != "password_enc"} | {
        "has_password": bool(value.get("password_enc"))
    }


@router.get("/smtp")
def get_smtp(db: Session = Depends(get_db)):
    row = db.get(Setting, "smtp")
    return _smtp_public(row.value) if row else None


@router.put("/smtp")
def put_smtp(body: SmtpIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(Setting, "smtp")
    existing = row.value if row else {}
    value = body.model_dump(exclude={"password"})
    if body.password is not None:
        value["password_enc"] = encrypt_secret(body.password) if body.password else None
    else:
        value["password_enc"] = existing.get("password_enc")
    if row:
        row.value = value
    else:
        db.add(Setting(key="smtp", value=value))
    db.commit()
    audit(db, user.username, "smtp_updated", f"host={body.host}:{body.port}")
    return _smtp_public(value)


@router.post("/smtp/test")
def test_smtp(db: Session = Depends(get_db), user: User = Depends(current_user)):
    row = db.get(Setting, "smtp")
    if not row:
        raise HTTPException(422, "Configure SMTP settings first")
    try:
        send_email(
            row.value,
            "[My Borg] Test notification",
            f"This is a test email from My Borg, requested by {user.username}. "
            "If you can read this, notifications are working.",
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, f"Sending failed: {exc}") from exc
    return {"ok": True}


@router.delete("/smtp")
def delete_smtp(user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(Setting, "smtp")
    if row:
        db.delete(row)
        db.commit()
    audit(db, user.username, "smtp_removed", "")
    return {"ok": True}


@router.get("/ssh-key")
def ssh_public_key():
    """The app's public key plus the one-liner users run to authorize it."""
    pubkey = ensure_app_key()
    return {
        "public_key": pubkey,
        "authorize_command": (
            f"mkdir -p ~/.ssh && chmod 700 ~/.ssh && "
            f"echo '{pubkey}' >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
        ),
    }


@router.get("/audit")
def audit_log(limit: int = 100, offset: int = 0, db: Session = Depends(get_db)):
    rows = db.execute(
        select(AuditLog).order_by(AuditLog.id.desc()).limit(min(limit, 500)).offset(offset)
    ).scalars().all()
    return [
        {
            "id": r.id,
            "user": r.user,
            "action": r.action,
            "detail": r.detail,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        for r in rows
    ]
