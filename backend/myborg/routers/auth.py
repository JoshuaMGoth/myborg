"""Auth routes: first-run setup, login, logout, current user."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import User
from ..security import (
    COOKIE_NAME,
    create_session,
    current_user,
    destroy_session,
    hash_password,
    has_users,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["auth"])


class SetupRequest(BaseModel):
    username: str = Field(min_length=3, max_length=64)
    password: str = Field(min_length=8, max_length=128)
    email: str | None = None


class LoginRequest(BaseModel):
    username: str
    password: str


def _set_cookie(response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE_NAME, token, httponly=True, samesite="lax", path="/",
    )


@router.get("/status")
def status(db: Session = Depends(get_db)):
    return {"needs_setup": not has_users(db)}


@router.post("/setup")
def setup(body: SetupRequest, response: Response, db: Session = Depends(get_db)):
    if has_users(db):
        raise HTTPException(403, "Setup already completed")
    user = User(
        username=body.username,
        password_hash=hash_password(body.password),
        email=body.email,
        is_admin=True,
    )
    db.add(user)
    db.commit()
    audit(db, user.username, "setup", "Initial admin account created")
    _set_cookie(response, create_session(db, user))
    return {"ok": True, "username": user.username}


@router.post("/login")
def login(body: LoginRequest, response: Response, db: Session = Depends(get_db)):
    user = db.execute(
        select(User).where(User.username == body.username)
    ).scalar_one_or_none()
    if not user or not verify_password(body.password, user.password_hash):
        audit(db, body.username, "login_failed", "Invalid credentials")
        raise HTTPException(401, "Invalid username or password")
    audit(db, user.username, "login", "")
    _set_cookie(response, create_session(db, user))
    return {"ok": True, "username": user.username}


@router.post("/logout")
def logout(request: Request, response: Response, db: Session = Depends(get_db)):
    token = request.cookies.get(COOKIE_NAME)
    if token:
        destroy_session(db, token)
    response.delete_cookie(COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return {"username": user.username, "email": user.email, "is_admin": user.is_admin}


class PasswordChange(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=128)


@router.post("/change-password")
def change_password(
    body: PasswordChange,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(401, "Current password is incorrect")
    user.password_hash = hash_password(body.new_password)
    db.merge(user)
    db.commit()
    audit(db, user.username, "password_changed", "")
    return {"ok": True}
