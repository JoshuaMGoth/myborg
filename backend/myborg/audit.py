"""Audit logging for consequential actions."""

from __future__ import annotations

from sqlalchemy.orm import Session

from .models import AuditLog


def audit(db: Session, user: str | None, action: str, detail: str = "") -> None:
    db.add(AuditLog(user=user, action=action, detail=detail))
    db.commit()
