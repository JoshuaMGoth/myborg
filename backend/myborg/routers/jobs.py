"""Backup job management and run history."""

from __future__ import annotations

from croniter import croniter
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import runner, scheduler
from ..audit import audit
from ..db import get_db
from ..models import BackupJob, JobRun, Repository, User
from ..security import current_user

router = APIRouter(prefix="/api/jobs", tags=["jobs"], dependencies=[Depends(current_user)])


class JobIn(BaseModel):
    repository_id: int
    name: str = Field(min_length=1, max_length=128)
    source_paths: list[str] = Field(min_length=1)
    excludes: list[str] = Field(default_factory=list)
    schedule_cron: str | None = None
    retention: dict | None = None
    prune_after_backup: bool = True
    enabled: bool = True


def _serialize(j: BackupJob, db: Session | None = None) -> dict:
    last_run = None
    if db is not None:
        lr = db.execute(
            select(JobRun).where(JobRun.job_id == j.id).order_by(JobRun.id.desc()).limit(1)
        ).scalar_one_or_none()
        if lr:
            last_run = _serialize_run(lr)
    return {
        "id": j.id,
        "repository_id": j.repository_id,
        "repository_name": j.repository.name if j.repository else None,
        "server_name": j.repository.server.name if j.repository and j.repository.server else None,
        "name": j.name,
        "source_paths": j.source_paths,
        "excludes": j.excludes,
        "schedule_cron": j.schedule_cron,
        "retention": j.retention,
        "prune_after_backup": j.prune_after_backup,
        "enabled": j.enabled,
        "last_run": last_run,
    }


def _serialize_run(r: JobRun) -> dict:
    return {
        "id": r.id,
        "job_id": r.job_id,
        "repository_id": r.repository_id,
        "kind": r.kind,
        "status": r.status,
        "trigger": r.trigger,
        "started_at": r.started_at.isoformat() if r.started_at else None,
        "finished_at": r.finished_at.isoformat() if r.finished_at else None,
        "progress": r.progress,
        "options": r.options,
        "stats": r.stats,
        "archive_name": r.archive_name,
    }


def _validate(body: JobIn, db: Session) -> None:
    if not db.get(Repository, body.repository_id):
        raise HTTPException(404, "Repository not found")
    if body.schedule_cron and not croniter.is_valid(body.schedule_cron):
        raise HTTPException(422, f"Invalid cron expression: {body.schedule_cron!r}")


@router.get("")
def list_jobs(db: Session = Depends(get_db)):
    jobs = db.execute(select(BackupJob).order_by(BackupJob.name)).scalars().all()
    return [_serialize(j, db) for j in jobs]


@router.post("", status_code=201)
def create_job(body: JobIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    _validate(body, db)
    job = BackupJob(**body.model_dump())
    db.add(job)
    db.commit()
    scheduler.sync_job(job)
    audit(db, user.username, "job_created", f"{body.name} (cron={body.schedule_cron})")
    return _serialize(job, db)


@router.get("/runs")
def list_runs(limit: int = 50, offset: int = 0, db: Session = Depends(get_db)):
    runs = db.execute(
        select(JobRun).order_by(JobRun.id.desc()).limit(min(limit, 200)).offset(offset)
    ).scalars().all()
    return [_serialize_run(r) for r in runs]


@router.get("/runs/{run_id}")
def get_run(run_id: int, db: Session = Depends(get_db)):
    run = db.get(JobRun, run_id)
    if not run:
        raise HTTPException(404, "Run not found")
    return {**_serialize_run(run), "log": run.log}


@router.post("/runs/{run_id}/cancel")
def cancel_run(run_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    run = db.get(JobRun, run_id)
    if not run:
        raise HTTPException(404, "Run not found")
    if run.status not in ("queued", "running"):
        raise HTTPException(409, "Run is not active")
    if not runner.cancel_run(run_id):
        # Not in this process (e.g. after restart) — mark it dead.
        run.status = "cancelled"
        db.commit()
    audit(db, user.username, "run_cancelled", f"run #{run_id}")
    return {"ok": True}


@router.get("/{job_id}")
def get_job(job_id: int, db: Session = Depends(get_db)):
    job = db.get(BackupJob, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    return _serialize(job, db)


@router.put("/{job_id}")
def update_job(job_id: int, body: JobIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = db.get(BackupJob, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    _validate(body, db)
    for key, value in body.model_dump().items():
        setattr(job, key, value)
    db.commit()
    scheduler.sync_job(job)
    audit(db, user.username, "job_updated", f"#{job_id} {body.name}")
    return _serialize(job, db)


@router.delete("/{job_id}")
def delete_job(job_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = db.get(BackupJob, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    name = job.name
    scheduler.remove_job(job_id)
    db.delete(job)
    db.commit()
    audit(db, user.username, "job_deleted", name)
    return {"ok": True}


@router.post("/{job_id}/run")
def run_now(job_id: int, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = db.get(BackupJob, job_id)
    if not job:
        raise HTTPException(404, "Job not found")
    active = db.execute(
        select(JobRun.id).where(JobRun.job_id == job_id, JobRun.status.in_(("queued", "running")))
    ).first()
    if active:
        raise HTTPException(409, "This job already has an active run")
    run = JobRun(job_id=job.id, repository_id=job.repository_id, kind="backup", trigger="manual")
    db.add(run)
    db.commit()
    audit(db, user.username, "backup_started", job.name)
    runner.start_run(run.id)
    return {"ok": True, "run_id": run.id}
