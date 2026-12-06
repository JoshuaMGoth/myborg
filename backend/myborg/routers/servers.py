"""Server management: CRUD, connection testing, Borg detection, setup wizard."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import borg
from ..audit import audit
from ..db import get_db
from ..models import Server, User, utcnow
from ..security import current_user
from ..sshconn import HostKeyMismatch, SSHError, connect, ensure_app_key, run_command

router = APIRouter(prefix="/api/servers", tags=["servers"], dependencies=[Depends(current_user)])


class ServerIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    host: str = Field(min_length=1, max_length=255)
    port: int = Field(default=22, ge=1, le=65535)
    username: str = Field(default="root", max_length=64)


def _serialize(s: Server) -> dict:
    return {
        "id": s.id,
        "name": s.name,
        "host": s.host,
        "port": s.port,
        "username": s.username,
        "status": s.status,
        "borg_version": s.borg_version,
        "os_info": s.os_info,
        "setup_complete": s.setup_complete,
        "host_key_fingerprint": s.host_key_fingerprint,
        "last_seen_at": s.last_seen_at.isoformat() if s.last_seen_at else None,
        "repo_count": len(s.repositories),
    }


@router.get("")
def list_servers(db: Session = Depends(get_db)):
    servers = db.execute(select(Server).order_by(Server.name)).scalars().all()
    return [_serialize(s) for s in servers]


@router.post("", status_code=201)
def create_server(body: ServerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    server = Server(**body.model_dump())
    db.add(server)
    db.commit()
    audit(db, user.username, "server_added", f"{body.name} ({body.username}@{body.host}:{body.port})")
    return _serialize(server)


@router.get("/{server_id}")
def get_server(server_id: int, db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    return _serialize(server)


@router.put("/{server_id}")
def update_server(server_id: int, body: ServerIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    changed_endpoint = (server.host, server.port) != (body.host, body.port)
    for key, value in body.model_dump().items():
        setattr(server, key, value)
    if changed_endpoint:
        server.host_key_fingerprint = None  # re-pin on next connect
        server.status = "unknown"
    db.commit()
    audit(db, user.username, "server_updated", f"#{server_id} {body.name}")
    return _serialize(server)


@router.delete("/{server_id}")
def delete_server(server_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    name = server.name
    db.delete(server)
    db.commit()
    audit(db, user.username, "server_deleted", name)
    return {"ok": True}


@router.post("/{server_id}/retrust")
def retrust(server_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Clear the pinned host key after a legitimate server reinstall."""
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    server.host_key_fingerprint = None
    db.commit()
    audit(db, user.username, "server_retrusted", f"#{server_id} {server.name}")
    return {"ok": True}


@router.post("/{server_id}/test")
async def test_connection(server_id: int, db: Session = Depends(get_db)):
    """Connect, pin host key if first time, detect Borg + OS. The core of
    auto-detection: any server that already has borg installed is recognized
    and marked setup_complete automatically."""
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    ensure_app_key()
    try:
        conn, fingerprint = await connect(
            server.host, server.port, server.username, server.host_key_fingerprint
        )
    except HostKeyMismatch as exc:
        server.status = "offline"
        db.commit()
        raise HTTPException(409, str(exc)) from exc
    except SSHError as exc:
        server.status = "offline"
        db.commit()
        raise HTTPException(502, str(exc)) from exc

    try:
        if not server.host_key_fingerprint:
            server.host_key_fingerprint = fingerprint

        os_result = await run_command(conn, borg.os_info_cmd())
        server.os_info = (os_result.stdout.strip().splitlines() or ["unknown"])[0][:255]

        version_result = await run_command(conn, borg.version_cmd())
        version = borg.parse_version(version_result.stdout + version_result.stderr)
        server.borg_version = version
        server.setup_complete = version is not None
        server.status = "online"
        server.last_seen_at = utcnow()
        db.commit()

        pkg_mgr = None
        if not version:
            pkg_result = await run_command(conn, borg.install_detect_cmd())
            pkg_mgr = pkg_result.stdout.strip() or "unknown"

        return {
            **_serialize(server),
            "borg_installed": version is not None,
            "package_manager": pkg_mgr,
            "install_command": borg.INSTALL_COMMANDS.get(pkg_mgr or "", None),
        }
    finally:
        conn.close()


@router.post("/{server_id}/install-borg")
async def install_borg(server_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Setup wizard: install Borg using the server's package manager."""
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    try:
        conn, _ = await connect(server.host, server.port, server.username, server.host_key_fingerprint)
    except (SSHError, HostKeyMismatch) as exc:
        raise HTTPException(502, str(exc)) from exc
    try:
        pkg_result = await run_command(conn, borg.install_detect_cmd())
        pkg_mgr = pkg_result.stdout.strip()
        command = borg.INSTALL_COMMANDS.get(pkg_mgr)
        if not command:
            raise HTTPException(
                422,
                "No supported package manager found. Install Borg manually: "
                "https://borgbackup.readthedocs.io/en/stable/installation.html",
            )
        result = await run_command(conn, command, timeout=600)
        if result.exit_status != 0:
            raise HTTPException(502, f"Install failed:\n{result.stderr[-2000:]}")

        version_result = await run_command(conn, borg.version_cmd())
        version = borg.parse_version(version_result.stdout + version_result.stderr)
        server.borg_version = version
        server.setup_complete = version is not None
        db.commit()
        audit(db, user.username, "borg_installed", f"{server.name}: borg {version}")
        return {"ok": True, "borg_version": version}
    finally:
        conn.close()


@router.get("/{server_id}/browse")
async def browse_paths(server_id: int, path: str = "/", db: Session = Depends(get_db)):
    """List remote directories, used by source/destination pickers."""
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    if "\x00" in path:
        raise HTTPException(400, "Invalid path")
    try:
        conn, _ = await connect(server.host, server.port, server.username, server.host_key_fingerprint)
    except (SSHError, HostKeyMismatch) as exc:
        raise HTTPException(502, str(exc)) from exc
    try:
        from ..sshconn import shell_quote

        result = await run_command(
            conn,
            f"find {shell_quote(path)} -maxdepth 1 -mindepth 1 -type d 2>/dev/null | sort | head -200",
        )
        dirs = [line for line in result.stdout.splitlines() if line.strip()]
        return {"path": path, "directories": dirs}
    finally:
        conn.close()
