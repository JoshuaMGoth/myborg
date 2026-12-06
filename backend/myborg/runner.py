"""Job runner: executes long-running borg operations over SSH.

Runs stream --log-json progress from stderr, update the JobRun row, and publish
live events to the in-process bus so the dashboard can render honest progress.

Progress percentages are *estimates* based on the previous successful run's
total size (Borg cannot know the total up front). The UI labels them as such.
"""

from __future__ import annotations

import asyncio
import datetime as dt
import logging

from sqlalchemy import select
from sqlalchemy.orm import Session

from . import borg, notify
from .db import session_factory
from .events import bus
from .models import BackupJob, JobRun, Repository, Server, utcnow
from .security import decrypt_secret
from .sshconn import SSHError, connect, run_command, shell_quote

log = logging.getLogger("myborg.runner")

MAX_LOG_CHARS = 200_000

# Serialize operations per repository (borg locks repos; avoid lock contention).
_repo_locks: dict[int, asyncio.Lock] = {}
_active_tasks: dict[int, object] = {}  # run_id -> cancellable task/future
_main_loop: asyncio.AbstractEventLoop | None = None


def set_main_loop(loop: asyncio.AbstractEventLoop) -> None:
    """Called once at startup so sync API routes can schedule runs."""
    global _main_loop
    _main_loop = loop


def _repo_lock(repo_id: int) -> asyncio.Lock:
    return _repo_locks.setdefault(repo_id, asyncio.Lock())


def _borg_env(repo: Repository) -> dict[str, str]:
    env = {"BORG_RELOCATED_REPO_ACCESS_IS_OK": "yes"}
    if repo.passphrase_enc:
        env["BORG_PASSPHRASE"] = decrypt_secret(repo.passphrase_enc)
    return env


def _publish_run(run: JobRun) -> None:
    bus.publish(
        "run_update",
        {
            "run_id": run.id,
            "job_id": run.job_id,
            "repository_id": run.repository_id,
            "kind": run.kind,
            "status": run.status,
            "progress": run.progress,
            "options": run.options,
            "archive_name": run.archive_name,
        },
    )


def start_run(run_id: int) -> None:
    """Schedule a queued JobRun for execution on the main event loop.

    Works from both async context (scheduler) and sync API routes running in
    worker threads.
    """
    if _main_loop is None or not _main_loop.is_running():
        raise RuntimeError("Runner not initialized (no main event loop)")
    future = asyncio.run_coroutine_threadsafe(_execute(run_id), _main_loop)
    _active_tasks[run_id] = future
    future.add_done_callback(lambda _f: _active_tasks.pop(run_id, None))


def cancel_run(run_id: int) -> bool:
    task = _active_tasks.get(run_id)
    if task is not None and not task.done():  # type: ignore[attr-defined]
        task.cancel()  # type: ignore[attr-defined]
        return True
    return False


async def _execute(run_id: int) -> None:
    db: Session = session_factory()()
    try:
        run = db.get(JobRun, run_id)
        if not run:
            return
        repo = db.get(Repository, run.repository_id) if run.repository_id else None
        if not repo:
            _finish(db, run, "failed", "Repository not found.")
            return
        server = db.get(Server, repo.server_id)
        if not server:
            _finish(db, run, "failed", "Server not found.")
            return

        async with _repo_lock(repo.id):
            run.status = "running"
            run.started_at = utcnow()
            db.commit()
            _publish_run(run)
            try:
                await _run_borg(db, run, repo, server)
            except asyncio.CancelledError:
                run.log += "\n[myborg] Run cancelled by user."
                _finish(db, run, "cancelled")
                raise
            except (SSHError, Exception) as exc:  # noqa: BLE001
                log.exception("Run %s failed", run_id)
                run.log += f"\n[myborg] {type(exc).__name__}: {exc}"
                _finish(db, run, "failed")
    finally:
        db.close()


def _estimate_total(db: Session, job_id: int | None) -> int | None:
    """Previous successful backup's original size, used for honest % estimates."""
    if not job_id:
        return None
    prev = db.execute(
        select(JobRun)
        .where(JobRun.job_id == job_id, JobRun.kind == "backup", JobRun.status == "success")
        .order_by(JobRun.id.desc())
        .limit(1)
    ).scalar_one_or_none()
    if prev and prev.stats and prev.stats.get("original_size"):
        return int(prev.stats["original_size"])
    return None


async def _run_borg(db: Session, run: JobRun, repo: Repository, server: Server) -> None:
    job = db.get(BackupJob, run.job_id) if run.job_id else None

    if run.kind == "backup":
        if not job:
            _finish(db, run, "failed", "Backup job not found.")
            return
        archive = f"{job.name}-{dt.datetime.now().strftime('%Y-%m-%d_%H-%M-%S')}"
        run.archive_name = archive
        command = borg.create_cmd(
            repo.path, archive, list(job.source_paths or []),
            list(job.excludes or []), repo.compression,
        )
    elif run.kind == "prune":
        opts = run.options or {}
        retention = opts.get("retention") or (run.progress or {}).get("retention") or (
            job.retention if job else None
        )
        if not retention:
            _finish(db, run, "failed", "No retention policy configured.")
            return
        command = borg.prune_cmd(repo.path, retention)
    elif run.kind == "compact":
        command = borg.compact_cmd(repo.path)
    elif run.kind == "check":
        opts = run.options or {}
        verify = bool(opts.get("verify_data") or (run.progress or {}).get("verify_data"))
        command = borg.check_cmd(repo.path, verify_data=verify)
    elif run.kind == "restore":
        opts = run.options or run.progress or {}
        command = borg.extract_cmd(
            repo.path, opts.get("archive", ""), opts.get("paths") or None,
            opts.get("dest_dir", "/tmp/myborg-restore"),
        )
    else:
        _finish(db, run, "failed", f"Unknown run kind: {run.kind}")
        return

    conn, _fp = await connect(
        server.host, server.port, server.username, server.host_key_fingerprint
    )
    try:
        estimate = _estimate_total(db, run.job_id) if run.kind == "backup" else None
        env = _borg_env(repo)
        exports = " ".join(f"{k}={shell_quote(v)}" for k, v in env.items())
        # sh -c ensures env vars apply across composite commands (cd && borg …)
        process = await conn.create_process(f"env {exports} sh -c {shell_quote(command)}")

        stdout_chunks: list[str] = []
        last_push = 0.0

        async def read_stdout() -> None:
            async for line in process.stdout:
                stdout_chunks.append(line)

        stdout_task = asyncio.create_task(read_stdout())

        async for line in process.stderr:
            event = borg.parse_log_json_line(line)
            if event is None:
                continue
            if event.kind == "archive_progress":
                percent = None
                if estimate and estimate > 0:
                    percent = min(99.0, event.original_size / estimate * 100)
                run.progress = {
                    "original_size": event.original_size,
                    "compressed_size": event.compressed_size,
                    "deduplicated_size": event.deduplicated_size,
                    "nfiles": event.nfiles,
                    "current_path": event.path[-120:],
                    "percent": percent,
                    "estimated": percent is not None,
                }
            elif event.kind == "progress_percent" and event.percent is not None:
                run.progress = {**(run.progress or {}), "percent": event.percent, "estimated": False}
            elif event.kind == "log":
                if len(run.log) < MAX_LOG_CHARS:
                    run.log += f"[{event.levelname}] {event.message}\n"

            now = asyncio.get_event_loop().time()
            if now - last_push > 0.7:  # throttle DB writes + SSE pushes
                last_push = now
                db.commit()
                _publish_run(run)

        await stdout_task
        completion = await process.wait()
        exit_status = completion.exit_status if completion.exit_status is not None else -1

        status = borg.classify_exit(exit_status)
        if run.kind == "backup" and status in ("success", "warning"):
            stats = borg.parse_create_stats("".join(stdout_chunks))
            if stats:
                run.stats = stats
        run.progress = {**(run.progress or {}), "percent": 100.0 if status != "failed" else None}
        _finish(db, run, status)

        if status in ("success", "warning") and run.kind == "backup" and job:
            await _post_backup(db, job, repo, server)
    finally:
        conn.close()


async def _post_backup(db: Session, job: BackupJob, repo: Repository, server: Server) -> None:
    """Refresh repo stats; chain an automatic prune when configured."""
    try:
        conn, _ = await connect(server.host, server.port, server.username, server.host_key_fingerprint)
        try:
            result = await run_command(conn, borg.repo_info_cmd(repo.path), env=_borg_env(repo), timeout=60)
            info = borg.parse_repo_info(result.stdout)
            if info:
                repo.stats = info
                db.commit()
        finally:
            conn.close()
    except SSHError:
        pass

    if job.prune_after_backup and job.retention:
        prune_run = JobRun(
            job_id=job.id, repository_id=repo.id, kind="prune",
            trigger="schedule", options={"retention": job.retention},
        )
        db.add(prune_run)
        db.commit()
        start_run(prune_run.id)


def _finish(db: Session, run: JobRun, status: str, message: str = "") -> None:
    if message:
        run.log += f"\n[myborg] {message}"
    run.status = status
    run.finished_at = utcnow()
    db.commit()
    _publish_run(run)
    notify.notify_run_finished(db, run)
