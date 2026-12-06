"""Archive browsing, restore, and deletion."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import borg, runner
from ..audit import audit
from ..db import get_db
from ..models import JobRun, Repository, User
from ..security import current_user
from ..sshconn import HostKeyMismatch, SSHError, connect, run_command

router = APIRouter(prefix="/api/archives", tags=["archives"], dependencies=[Depends(current_user)])


def _borg_env(repo: Repository) -> dict[str, str]:
    from ..runner import _borg_env as env_fn

    return env_fn(repo)


async def _conn_for(repo: Repository):
    server = repo.server
    try:
        conn, _ = await connect(server.host, server.port, server.username, server.host_key_fingerprint)
        return conn
    except (SSHError, HostKeyMismatch) as exc:
        raise HTTPException(502, str(exc)) from exc


def _repo_or_404(repo_id: int, db: Session) -> Repository:
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")
    return repo


@router.get("/{repo_id}")
async def list_archives(repo_id: int, db: Session = Depends(get_db)):
    repo = _repo_or_404(repo_id, db)
    conn = await _conn_for(repo)
    try:
        result = await run_command(conn, borg.list_archives_cmd(repo.path), env=_borg_env(repo), timeout=120)
        if result.exit_status not in (0, 1):
            raise HTTPException(502, f"borg list failed:\n{result.stderr[-2000:]}")
        return {"archives": borg.parse_archives_list(result.stdout)}
    finally:
        conn.close()


@router.get("/{repo_id}/{archive_name}/info")
async def archive_info(repo_id: int, archive_name: str, db: Session = Depends(get_db)):
    repo = _repo_or_404(repo_id, db)
    conn = await _conn_for(repo)
    try:
        result = await run_command(
            conn, borg.archive_info_cmd(repo.path, archive_name), env=_borg_env(repo), timeout=120
        )
        if result.exit_status not in (0, 1):
            raise HTTPException(502, f"borg info failed:\n{result.stderr[-2000:]}")
        import json

        try:
            doc = json.loads(result.stdout)
            archives = doc.get("archives", [])
            return archives[0] if archives else {}
        except json.JSONDecodeError:
            return {}
    finally:
        conn.close()


@router.get("/{repo_id}/{archive_name}/contents")
async def archive_contents(
    repo_id: int, archive_name: str, prefix: str = "", db: Session = Depends(get_db)
):
    """List entries in an archive, optionally under a path prefix."""
    repo = _repo_or_404(repo_id, db)
    conn = await _conn_for(repo)
    try:
        result = await run_command(
            conn,
            borg.list_contents_cmd(repo.path, archive_name, prefix) + " | head -2000",
            env=_borg_env(repo),
            timeout=300,
        )
        if result.exit_status not in (0, 1):
            raise HTTPException(502, f"borg list failed:\n{result.stderr[-2000:]}")
        items = borg.parse_json_lines(result.stdout)
        return {
            "entries": [
                {
                    "path": i.get("path"),
                    "type": i.get("type"),
                    "size": i.get("size"),
                    "mtime": i.get("mtime"),
                }
                for i in items
            ],
            "truncated": len(items) >= 2000,
        }
    finally:
        conn.close()


class RestoreIn(BaseModel):
    paths: list[str] = Field(default_factory=list)  # empty = entire archive
    dest_dir: str = Field(min_length=1)
    dry_run: bool = False


@router.post("/{repo_id}/{archive_name}/restore")
async def restore(
    body: RestoreIn,
    repo_id: int,
    archive_name: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Restore into dest_dir on the repository's server. Restores never
    overwrite in place implicitly — users choose the destination directory."""
    repo = _repo_or_404(repo_id, db)
    run = JobRun(
        repository_id=repo.id,
        kind="restore",
        trigger="manual",
        archive_name=archive_name,
        progress={"archive": archive_name, "paths": body.paths, "dest_dir": body.dest_dir},
    )
    db.add(run)
    db.commit()
    audit(
        db, user.username, "restore_started",
        f"{repo.name}::{archive_name} -> {body.dest_dir} ({len(body.paths) or 'all'} paths)",
    )
    runner.start_run(run.id)
    return {"ok": True, "run_id": run.id}


@router.delete("/{repo_id}/{archive_name}")
async def delete_archive(
    repo_id: int, archive_name: str, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    repo = _repo_or_404(repo_id, db)
    conn = await _conn_for(repo)
    try:
        result = await run_command(
            conn, borg.delete_archive_cmd(repo.path, archive_name), env=_borg_env(repo), timeout=600
        )
        if result.exit_status not in (0, 1):
            raise HTTPException(502, f"borg delete failed:\n{result.stderr[-2000:]}")
        audit(db, user.username, "archive_deleted", f"{repo.name}::{archive_name}")
        return {"ok": True}
    finally:
        conn.close()
