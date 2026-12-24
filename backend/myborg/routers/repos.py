"""Repository management: create, adopt existing, info, maintenance."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import borg, catalog, runner
from ..audit import audit
from ..db import get_db
from ..models import JobRun, Repository, Server, User
from ..security import current_user, encrypt_secret
from ..sshconn import HostKeyMismatch, SSHError, connect, run_command

router = APIRouter(prefix="/api/repos", tags=["repositories"], dependencies=[Depends(current_user)])


class RepoIn(BaseModel):
    server_id: int
    name: str = Field(min_length=1, max_length=128)
    path: str = Field(min_length=1, max_length=512)
    encryption: str = Field(default="repokey-blake2")
    passphrase: str | None = None
    compression: str = Field(default="zstd,3")
    # "create" initializes a new repo; "adopt" registers an existing one.
    mode: str = Field(default="create", pattern="^(create|adopt)$")


def _serialize(r: Repository) -> dict:
    return {
        "id": r.id,
        "server_id": r.server_id,
        "server_name": r.server.name if r.server else None,
        "name": r.name,
        "path": r.path,
        "encryption": r.encryption,
        "compression": r.compression,
        "has_passphrase": bool(r.passphrase_enc),
        "stats": r.stats,
        "job_count": len(r.jobs),
        "created_at": r.created_at.isoformat() if r.created_at else None,
    }


def _borg_env(repo: Repository) -> dict[str, str]:
    from ..runner import _borg_env as env_fn

    return env_fn(repo)


async def _conn_for(server: Server):
    try:
        conn, _ = await connect(server.host, server.port, server.username, server.host_key_fingerprint)
        return conn
    except (SSHError, HostKeyMismatch) as exc:
        raise HTTPException(502, str(exc)) from exc


@router.get("")
def list_repos(db: Session = Depends(get_db)):
    repos = db.execute(select(Repository).order_by(Repository.name)).scalars().all()
    return [_serialize(r) for r in repos]


@router.get("/options")
def repo_options():
    return {
        "encryption_modes": borg.ENCRYPTION_MODES,
        "compression_presets": borg.COMPRESSION_PRESETS,
    }


@router.post("", status_code=201)
async def create_repo(body: RepoIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    server = db.get(Server, body.server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    if body.encryption != "none" and not body.passphrase and body.mode == "create":
        raise HTTPException(422, "A passphrase is required for encrypted repositories")
    if body.encryption not in borg.ENCRYPTION_MODES:
        raise HTTPException(422, f"Unknown encryption mode: {body.encryption}")

    repo = Repository(
        server_id=body.server_id,
        name=body.name,
        path=body.path,
        encryption=body.encryption,
        compression=body.compression,
        passphrase_enc=encrypt_secret(body.passphrase) if body.passphrase else None,
    )

    conn = await _conn_for(server)
    try:
        if body.mode == "create":
            # Ensure the parent directory exists for local filesystem paths.
            if body.path.startswith("/"):
                from ..sshconn import shell_quote

                parent = body.path.rsplit("/", 1)[0] or "/"
                await run_command(conn, f"mkdir -p {shell_quote(parent)}")
            env = {"BORG_PASSPHRASE": body.passphrase} if body.passphrase else {}
            result = await run_command(conn, borg.init_cmd(body.path, body.encryption), env=env, timeout=120)
            if result.exit_status not in (0, 1):
                raise HTTPException(502, f"borg init failed:\n{result.stderr[-2000:]}")
        # Verify we can read the repo (works for both create and adopt).
        env = {"BORG_PASSPHRASE": body.passphrase} if body.passphrase else {}
        env["BORG_RELOCATED_REPO_ACCESS_IS_OK"] = "yes"
        info_result = await run_command(conn, borg.repo_info_cmd(body.path), env=env, timeout=120)
        if info_result.exit_status not in (0, 1):
            raise HTTPException(
                502,
                "Could not access repository (wrong passphrase or path?):\n"
                + info_result.stderr[-2000:],
            )
        repo.stats = borg.parse_repo_info(info_result.stdout)
        detected = repo.stats.get("encryption_mode") if repo.stats else None
        if body.mode == "adopt" and detected:
            repo.encryption = detected
    finally:
        conn.close()

    db.add(repo)
    db.commit()
    audit(db, user.username, f"repo_{body.mode}", f"{body.name} at {server.name}:{body.path}")
    return _serialize(repo)


@router.get("/{repo_id}")
def get_repo(repo_id: int, db: Session = Depends(get_db)):
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")
    return _serialize(repo)


@router.delete("/{repo_id}")
def delete_repo(repo_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    """Removes the repository from My Borg only — never deletes data on disk."""
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")
    name = repo.name
    db.delete(repo)
    db.commit()
    catalog.forget_repo(repo_id)
    audit(db, user.username, "repo_removed", f"{name} (data on disk untouched)")
    return {"ok": True}


@router.post("/{repo_id}/refresh")
async def refresh_info(repo_id: int, db: Session = Depends(get_db)):
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")
    conn = await _conn_for(repo.server)
    try:
        result = await run_command(conn, borg.repo_info_cmd(repo.path), env=_borg_env(repo), timeout=120)
        if result.exit_status not in (0, 1):
            raise HTTPException(502, f"borg info failed:\n{result.stderr[-2000:]}")
        repo.stats = borg.parse_repo_info(result.stdout)
        db.commit()
        return _serialize(repo)
    finally:
        conn.close()


class MaintenanceIn(BaseModel):
    action: str = Field(pattern="^(check|check_verify|compact|break_lock)$")


@router.post("/{repo_id}/maintenance")
async def maintenance(body: MaintenanceIn, repo_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")

    if body.action == "break_lock":
        conn = await _conn_for(repo.server)
        try:
            result = await run_command(conn, borg.break_lock_cmd(repo.path), env=_borg_env(repo), timeout=60)
            if result.exit_status not in (0, 1):
                raise HTTPException(502, f"break-lock failed:\n{result.stderr[-2000:]}")
            audit(db, user.username, "repo_break_lock", repo.name)
            return {"ok": True}
        finally:
            conn.close()

    kind = "compact" if body.action == "compact" else "check"
    run = JobRun(
        repository_id=repo.id,
        kind=kind,
        trigger="manual",
        options={"verify_data": body.action == "check_verify"} if kind == "check" else None,
    )
    db.add(run)
    db.commit()
    audit(db, user.username, f"repo_{kind}", repo.name)
    runner.start_run(run.id)
    return {"ok": True, "run_id": run.id}


class PrunePreviewIn(BaseModel):
    retention: dict


@router.post("/{repo_id}/prune-preview")
async def prune_preview(body: PrunePreviewIn, repo_id: int, db: Session = Depends(get_db)):
    """Dry-run prune so users can see exactly what would be deleted."""
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")
    if not any(body.retention.get(k) for k in body.retention):
        raise HTTPException(422, "Retention policy is empty")
    conn = await _conn_for(repo.server)
    try:
        result = await run_command(
            conn, borg.prune_cmd(repo.path, body.retention, dry_run=True),
            env=_borg_env(repo), timeout=300,
        )
        if result.exit_status not in (0, 1):
            raise HTTPException(502, f"prune preview failed:\n{result.stderr[-2000:]}")
        keep, prune = [], []
        for event in (borg.parse_log_json_line(l) for l in result.stderr.splitlines()):
            if event and event.kind == "log":
                text = event.message
                if text.startswith("Keeping archive"):
                    keep.append(text)
                elif text.startswith(("Would prune", "Pruning archive")):
                    prune.append(text)
        return {"keep": keep, "prune": prune}
    finally:
        conn.close()


@router.post("/{repo_id}/prune")
async def run_prune(body: PrunePreviewIn, repo_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")
    run = JobRun(
        repository_id=repo.id, kind="prune", trigger="manual",
        options={"retention": body.retention},
    )
    db.add(run)
    db.commit()
    audit(db, user.username, "repo_prune", f"{repo.name} retention={body.retention}")
    runner.start_run(run.id)
    return {"ok": True, "run_id": run.id}
