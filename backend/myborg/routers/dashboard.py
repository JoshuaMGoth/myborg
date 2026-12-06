"""Dashboard summary and live SSE event stream."""

from __future__ import annotations

import asyncio
import datetime as dt

from fastapi import APIRouter, Depends, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..db import get_db
from ..events import bus
from ..models import BackupJob, JobRun, Repository, Server
from ..security import current_user

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"], dependencies=[Depends(current_user)])


@router.get("/summary")
def summary(db: Session = Depends(get_db)):
    servers = db.execute(select(Server)).scalars().all()
    repo_count = db.execute(select(func.count(Repository.id))).scalar() or 0
    job_count = db.execute(select(func.count(BackupJob.id))).scalar() or 0

    since = dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=30)
    recent = db.execute(
        select(JobRun.status, func.count(JobRun.id))
        .where(JobRun.started_at >= since)
        .group_by(JobRun.status)
    ).all()
    status_counts = {status: count for status, count in recent}

    active = db.execute(
        select(JobRun).where(JobRun.status.in_(("queued", "running"))).order_by(JobRun.id.desc())
    ).scalars().all()

    latest = db.execute(
        select(JobRun).order_by(JobRun.id.desc()).limit(10)
    ).scalars().all()

    return {
        "servers": {
            "total": len(servers),
            "online": sum(1 for s in servers if s.status == "online"),
            "offline": sum(1 for s in servers if s.status == "offline"),
            "needs_setup": sum(1 for s in servers if not s.setup_complete),
        },
        "repositories": repo_count,
        "jobs": job_count,
        "runs_30d": status_counts,
        "active_runs": [
            {
                "id": r.id,
                "job_id": r.job_id,
                "repository_id": r.repository_id,
                "kind": r.kind,
                "status": r.status,
                "progress": r.progress,
                "archive_name": r.archive_name,
                "started_at": r.started_at.isoformat() if r.started_at else None,
            }
            for r in active
        ],
        "recent_runs": [
            {
                "id": r.id,
                "job_id": r.job_id,
                "kind": r.kind,
                "status": r.status,
                "archive_name": r.archive_name,
                "started_at": r.started_at.isoformat() if r.started_at else None,
                "finished_at": r.finished_at.isoformat() if r.finished_at else None,
            }
            for r in latest
        ],
    }


stream_router = APIRouter(prefix="/api", tags=["events"])


@stream_router.get("/events")
async def events(request: Request, _user=Depends(current_user)):
    """Server-sent events stream for live dashboard/run updates."""

    async def generator():
        queue = bus.subscribe()
        try:
            yield "retry: 3000\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    payload = await asyncio.wait_for(queue.get(), timeout=25)
                    yield f"data: {payload}\n\n"
                except asyncio.TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            bus.unsubscribe(queue)

    return StreamingResponse(
        generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
