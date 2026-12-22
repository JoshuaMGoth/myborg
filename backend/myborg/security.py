"""Security primitives: password hashing, session tokens, secret encryption.

Repository passphrases are encrypted at rest with Fernet using a key generated
on first run and stored (0600) in the data directory. This protects secrets in
database backups/dumps; an attacker with full filesystem access to the data
directory is outside this threat model (see docs/security.md).
"""

from __future__ import annotations

import datetime as dt
import hashlib
import secrets

import bcrypt
from cryptography.fernet import Fernet
from fastapi import Depends, HTTPException, Request
from sqlalchemy import select
from sqlalchemy.orm import Session

from . import config
from .db import get_db
from .models import ApiToken, AuthSession, User, utcnow

COOKIE_NAME = "myborg_session"

_fernet: Fernet | None = None


def get_fernet() -> Fernet:
    global _fernet
    if _fernet is None:
        config.ensure_dirs()
        if not config.SECRET_KEY_PATH.exists():
            config.SECRET_KEY_PATH.write_bytes(Fernet.generate_key())
            config.SECRET_KEY_PATH.chmod(0o600)
        _fernet = Fernet(config.SECRET_KEY_PATH.read_bytes())
    return _fernet


def encrypt_secret(plaintext: str) -> str:
    return get_fernet().encrypt(plaintext.encode()).decode()


def decrypt_secret(ciphertext: str) -> str:
    return get_fernet().decrypt(ciphertext.encode()).decode()


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt()).decode()


def verify_password(password: str, password_hash: str) -> bool:
    try:
        return bcrypt.checkpw(password.encode(), password_hash.encode())
    except ValueError:
        return False


def create_session(db: Session, user: User) -> str:
    token = secrets.token_urlsafe(32)
    db.add(
        AuthSession(
            token=token,
            user_id=user.id,
            expires_at=utcnow() + dt.timedelta(hours=config.SESSION_HOURS),
        )
    )
    db.commit()
    return token


def destroy_session(db: Session, token: str) -> None:
    sess = db.get(AuthSession, token)
    if sess:
        db.delete(sess)
        db.commit()


def hash_api_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_api_token() -> str:
    return "mb_" + secrets.token_urlsafe(32)


def _bearer_token(request: Request) -> str | None:
    auth = request.headers.get("authorization", "")
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return request.headers.get("x-api-token") or None


def _user_for_token(db: Session, token: str) -> User:
    row = db.execute(
        select(ApiToken).where(
            ApiToken.token_hash == hash_api_token(token), ApiToken.revoked.is_(False)
        )
    ).scalar_one_or_none()
    if not row:
        raise HTTPException(401, "Invalid API token")
    user = db.get(User, row.user_id)
    if not user:
        raise HTTPException(401, "User not found")
    row.last_used_at = utcnow()
    db.commit()
    return user


def current_user(request: Request, db: Session = Depends(get_db)) -> User:
    bearer = _bearer_token(request)
    if bearer:
        return _user_for_token(db, bearer)
    token = request.cookies.get(COOKIE_NAME)
    if not token:
        raise HTTPException(401, "Not authenticated")
    sess = db.get(AuthSession, token)
    if not sess:
        raise HTTPException(401, "Session expired")
    expires = sess.expires_at
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=dt.timezone.utc)
    if expires < utcnow():
        db.delete(sess)
        db.commit()
        raise HTTPException(401, "Session expired")
    user = db.get(User, sess.user_id)
    if not user:
        raise HTTPException(401, "User not found")
    return user


def has_users(db: Session) -> bool:
    return db.execute(select(User.id).limit(1)).first() is not None
