"""Integration endpoints for external managers (RIOT).

A single overview payload plus a "back up now" action are enough for RIOT to
drive My Borg: archive browsing, restore and run details already live under
/api/archives and /api/jobs and accept the same bearer tokens.
"""

from __future__ import annotations

import datetime as dt

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from ..audit import audit
from ..db import get_db
from ..models import BackupJob, JobRun, Repository, Server, User, utcnow
from ..runner import start_run
from ..security import current_user

router = APIRouter(prefix="/api/integration", tags=["integration"], dependencies=[Depends(current_user)])

_ACTIVE = ("queued", "running")
_SUCCESS = ("success", "warning")


def _iso(value) -> str | None:
    if value is None:
        return None
    if isinstance(value, str):
        return value
    if value.tzinfo is None:
        value = value.replace(tzinfo=dt.timezone.utc)
    return value.isoformat()


def _run_brief(r: JobRun) -> dict:
    return {
        "id": r.id,
        "kind": r.kind,
        "status": r.status,
        "trigger": r.trigger,
        "started_at": _iso(r.started_at),
        "finished_at": _iso(r.finished_at),
        "progress": r.progress,
        "archive_name": r.archive_name,
        "stats": r.stats,
    }


def _server_payload(server: Server, db: Session) -> dict:
    repos = db.execute(
        select(Repository).where(Repository.server_id == server.id).order_by(Repository.name)
    ).scalars().all()
    repo_ids = [r.id for r in repos]
    jobs = []
    runs: list[JobRun] = []
    if repo_ids:
        jobs = db.execute(
            select(BackupJob)
            .where(BackupJob.repository_id.in_(repo_ids))
            .order_by(BackupJob.name)
        ).scalars().all()
        runs = db.execute(
            select(JobRun)
            .where(JobRun.repository_id.in_(repo_ids))
            .order_by(JobRun.id.desc())
            .limit(200)
        ).scalars().all()

    last_success = None
    active = 0
    for r in runs:
        if r.status in _ACTIVE:
            active += 1
        elif r.status in _SUCCESS and r.kind == "backup" and last_success is None:
            last_success = r.finished_at or r.started_at

    return {
        "id": server.id,
        "name": server.name,
        "host": server.host,
        "port": server.port,
        "username": server.username,
        "status": server.status,
        "borg_version": server.borg_version,
        "os_info": server.os_info,
        "setup_complete": server.setup_complete,
        "last_seen_at": _iso(server.last_seen_at),
        "repositories": [
            {"id": r.id, "name": r.name, "path": r.path, "stats": r.stats} for r in repos
        ],
        "jobs": [
            {
                "id": j.id,
                "name": j.name,
                "enabled": j.enabled,
                "schedule_cron": j.schedule_cron,
                "repository_id": j.repository_id,
            }
            for j in jobs
        ],
        "last_backup_at": _iso(last_success),
        "active_runs": active,
        "recent_runs": [_run_brief(r) for r in runs[:10]],
    }


@router.get("/overview")
def overview(db: Session = Depends(get_db)):
    servers = db.execute(select(Server).order_by(Server.name)).scalars().all()
    payload = [_server_payload(s, db) for s in servers]
    return {
        "generated_at": utcnow().isoformat(),
        "totals": {
            "servers": len(payload),
            "repositories": sum(len(s["repositories"]) for s in payload),
            "jobs": sum(len(s["jobs"]) for s in payload),
            "active_runs": sum(s["active_runs"] for s in payload),
        },
        "servers": payload,
    }


@router.post("/servers/{server_id}/backup")
def backup_now(
    server_id: int,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Queue a backup run for every enabled job on the server's repositories."""
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    repo_ids = [
        r.id
        for r in db.execute(
            select(Repository.id).where(Repository.server_id == server.id)
        ).scalars().all()
    ]
    if not repo_ids:
        raise HTTPException(409, "This server has no repositories yet")
    jobs = db.execute(
        select(BackupJob).where(
            BackupJob.repository_id.in_(repo_ids), BackupJob.enabled.is_(True)
        )
    ).scalars().all()
    if not jobs:
        raise HTTPException(409, "This server has no enabled backup jobs")

    run_ids, skipped = [], 0
    for job in jobs:
        active = db.execute(
            select(JobRun.id).where(
                JobRun.job_id == job.id, JobRun.status.in_(_ACTIVE)
            )
        ).first()
        if active:
            skipped += 1
            continue
        run = JobRun(
            job_id=job.id, repository_id=job.repository_id, kind="backup", trigger="manual"
        )
        db.add(run)
        db.commit()
        start_run(run.id)
        run_ids.append(run.id)

    audit(db, user.username, "backup_now", f"{server.name}: {len(run_ids)} run(s) queued")
    if not run_ids:
        raise HTTPException(409, "All jobs already have an active run")
    return {"ok": True, "run_ids": run_ids, "skipped": skipped}
