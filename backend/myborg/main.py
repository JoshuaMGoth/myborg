"""My Borg FastAPI application entry point."""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from . import __version__, catalog, config, scheduler
from .db import init_db, session_factory
from .models import JobRun
from .routers import archives, auth, dashboard, discover, integration, jobs, repos, servers, settings, system, tokens
from .routers.dashboard import stream_router
from .sshconn import ensure_app_key

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(levelname)s %(message)s")
log = logging.getLogger("myborg")


def _recover_orphaned_runs() -> None:
    """Mark runs left 'running' by a previous process as failed."""
    db = session_factory()()
    try:
        orphans = db.query(JobRun).filter(JobRun.status.in_(("queued", "running"))).all()
        for run in orphans:
            run.status = "failed"
            run.log += "\n[myborg] Interrupted by application restart."
        if orphans:
            db.commit()
            log.warning("Marked %d orphaned run(s) as failed after restart", len(orphans))
    finally:
        db.close()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    import asyncio

    from . import runner

    config.ensure_dirs()
    init_db()
    ensure_app_key()
    _recover_orphaned_runs()
    catalog.cleanup_partial()
    runner.set_main_loop(asyncio.get_running_loop())
    scheduler.start()
    log.info("My Borg started — data dir: %s", config.DATA_DIR)
    yield
    scheduler.shutdown()
    await catalog.shutdown()


app = FastAPI(title="My Borg", version=__version__, lifespan=lifespan)

app.include_router(auth.router)
app.include_router(servers.router)
app.include_router(repos.router)
app.include_router(jobs.router)
app.include_router(archives.router)
app.include_router(settings.router)
app.include_router(discover.router)
app.include_router(system.router)
app.include_router(dashboard.router)
app.include_router(stream_router)
app.include_router(integration.router)
app.include_router(tokens.router)


@app.get("/api/health")
def health():
    return {"ok": True, "app": "myborg", "version": __version__}


# ---------------------------------------------------------------------------
# Serve the built SPA (production). In development the Vite dev server proxies
# /api to this backend instead.
# ---------------------------------------------------------------------------
static_dir: Path = config.STATIC_DIR
if static_dir.is_dir():
    app.mount("/assets", StaticFiles(directory=static_dir / "assets"), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def spa(full_path: str):
        candidate = (static_dir / full_path).resolve()
        if (
            full_path
            and candidate.is_file()
            and candidate.is_relative_to(static_dir.resolve())
        ):
            return FileResponse(candidate)
        # Always check for a newer page, so an update shows up right away.
        return FileResponse(static_dir / "index.html", headers={"Cache-Control": "no-cache"})
