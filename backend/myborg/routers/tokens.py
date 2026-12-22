"""API token management for external integrations (RIOT, scripts, CI)."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import ApiToken, User
from ..security import current_user, hash_api_token, new_api_token

router = APIRouter(prefix="/api/tokens", tags=["tokens"], dependencies=[Depends(current_user)])


class TokenIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)


def _serialize(t: ApiToken) -> dict:
    return {
        "id": t.id,
        "name": t.name,
        "created_at": t.created_at.isoformat() if t.created_at else None,
        "last_used_at": t.last_used_at.isoformat() if t.last_used_at else None,
        "revoked": t.revoked,
    }


@router.get("")
def list_tokens(user: User = Depends(current_user), db: Session = Depends(get_db)):
    rows = db.execute(
        select(ApiToken).where(ApiToken.user_id == user.id).order_by(ApiToken.id.desc())
    ).scalars().all()
    # Token plaintext is never stored, so only metadata can be listed.
    return [_serialize(t) for t in rows]


@router.post("", status_code=201)
def create_token(body: TokenIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    token = new_api_token()
    row = ApiToken(name=body.name.strip(), token_hash=hash_api_token(token), user_id=user.id)
    db.add(row)
    db.commit()
    audit(db, user.username, "api_token_created", body.name.strip())
    return {"id": row.id, "name": row.name, "token": token}


@router.delete("/{token_id}")
def revoke_token(token_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    row = db.get(ApiToken, token_id)
    if not row or row.user_id != user.id:
        raise HTTPException(404, "Token not found")
    row.revoked = True
    db.commit()
    audit(db, user.username, "api_token_revoked", row.name)
    return {"ok": True}
