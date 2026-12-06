"""Backup scheduling with APScheduler (cron expressions)."""

from __future__ import annotations

import logging

from apscheduler.schedulers.asyncio import AsyncIOScheduler
from apscheduler.triggers.cron import CronTrigger
from sqlalchemy import select

from . import runner
from .db import session_factory
from .models import BackupJob, JobRun

log = logging.getLogger("myborg.scheduler")

scheduler = AsyncIOScheduler()


def _job_id(job: BackupJob) -> str:
    return f"backup-{job.id}"


async def _trigger_backup(backup_job_id: int) -> None:
    db = session_factory()()
    try:
        job = db.get(BackupJob, backup_job_id)
        if not job or not job.enabled:
            return
        # Skip if a run for this job is already queued/running.
        active = db.execute(
            select(JobRun.id).where(
                JobRun.job_id == backup_job_id,
                JobRun.status.in_(("queued", "running")),
            )
        ).first()
        if active:
            log.info("Skipping scheduled backup for job %s: already running", backup_job_id)
            return
        run = JobRun(
            job_id=job.id,
            repository_id=job.repository_id,
            kind="backup",
            trigger="schedule",
        )
        db.add(run)
        db.commit()
        runner.start_run(run.id)
    finally:
        db.close()


def sync_job(job: BackupJob) -> None:
    """Add/update/remove the APScheduler entry for one BackupJob."""
    sid = _job_id(job)
    existing = scheduler.get_job(sid)
    if existing:
        scheduler.remove_job(sid)
    if job.enabled and job.schedule_cron:
        try:
            trigger = CronTrigger.from_crontab(job.schedule_cron)
        except ValueError:
            log.error("Invalid cron for job %s: %r", job.id, job.schedule_cron)
            return
        scheduler.add_job(
            _trigger_backup, trigger, args=[job.id], id=sid,
            misfire_grace_time=3600, coalesce=True,
        )


def remove_job(backup_job_id: int) -> None:
    sid = f"backup-{backup_job_id}"
    if scheduler.get_job(sid):
        scheduler.remove_job(sid)


def start() -> None:
    db = session_factory()()
    try:
        for job in db.execute(select(BackupJob)).scalars():
            sync_job(job)
    finally:
        db.close()
    scheduler.start()


def shutdown() -> None:
    if scheduler.running:
        scheduler.shutdown(wait=False)
