"""Archive browsing, search, download, restore, and deletion."""

from __future__ import annotations

import asyncio
import json
import re
import secrets
import tarfile
import time
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import Response, StreamingResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import borg, catalog, downloads, runner
from ..archive_index import clean_path
from ..audit import audit
from ..db import get_db
from ..gate import repo_gate
from ..models import JobRun, Repository, User
from ..security import current_user
from ..sshconn import HostKeyMismatch, SSHError, run_command

router = APIRouter(prefix="/api/archives", tags=["archives"], dependencies=[Depends(current_user)])

# The whole remote command must fit in one argument (128 KB on Linux).
MAX_SELECTION_BYTES = 60_000
TICKET_SECONDS = 300


class SafeJSON(Response):
    """JSON that survives file names which are not valid Unicode."""

    media_type = "application/json"

    def render(self, content) -> bytes:
        return json.dumps(content, ensure_ascii=True, separators=(",", ":")).encode()


def _repo_or_404(repo_id: int, db: Session) -> Repository:
    repo = db.get(Repository, repo_id)
    if not repo:
        raise HTTPException(404, "Repository not found")
    return repo


async def _connect(target: catalog.Target):
    try:
        return await target.connect()
    except (SSHError, HostKeyMismatch) as exc:
        raise HTTPException(502, str(exc)) from exc


async def _archive_or_404(target: catalog.Target, name: str) -> dict:
    try:
        archive = await catalog.find_archive(target, name)
    except (SSHError, HostKeyMismatch) as exc:
        raise HTTPException(502, str(exc)) from exc
    if not archive:
        raise HTTPException(404, "Backup not found. It may have been removed by the retention policy.")
    return archive


def _expected_entries(repo_id: int, name: str, db: Session) -> int | None:
    """How many files to expect, from the run that made this or a later backup."""
    runs = db.execute(
        select(JobRun)
        .where(JobRun.repository_id == repo_id, JobRun.kind == "backup", JobRun.stats.is_not(None))
        .order_by(JobRun.id.desc()).limit(50)
    ).scalars().all()
    best = next((r for r in runs if r.archive_name == name), runs[0] if runs else None)
    return (best.stats or {}).get("nfiles") if best else None


def _selection(paths: list[str]) -> list[str]:
    cleaned = []
    for path in paths:
        if "\x00" in path:
            raise HTTPException(422, "Invalid path")
        try:
            path.encode("utf-8")
        except UnicodeEncodeError as exc:
            raise HTTPException(
                422, "One of these names has characters that can't be sent. Choose the folder it is in instead."
            ) from exc
        if cleaned_path := clean_path(path):
            cleaned.append(cleaned_path)
    cleaned = sorted(set(cleaned))
    # A folder already includes everything below it.
    result: list[str] = []
    chosen: set[str] = set()
    for path in cleaned:
        parts = path.split("/")
        if not any("/".join(parts[:i]) in chosen for i in range(1, len(parts))):
            chosen.add(path)
            result.append(path)
    if sum(len(p.encode()) + 10 for p in result) > MAX_SELECTION_BYTES:
        raise HTTPException(422, "Too many separate items selected. Choose the folder that contains them instead.")
    return result


# -- downloads ---------------------------------------------------------------
# The browser fetches a file with a plain GET so its own download manager can
# take over, but a selection can be too long for a URL. So the selection is
# posted first and exchanged for a short-lived, single-use ticket.

_tickets: dict[str, dict] = {}
_background_tasks: set[asyncio.Task] = set()


def _background(coroutine) -> None:
    task = asyncio.get_running_loop().create_task(coroutine)
    _background_tasks.add(task)
    task.add_done_callback(_background_tasks.discard)


@router.get("/download/{ticket}")
async def download(ticket: str, request: Request, user: User = Depends(current_user), db: Session = Depends(get_db)):
    job = _tickets.pop(ticket, None)
    if not job or job["expires"] < time.monotonic() or job["user_id"] != user.id:
        raise HTTPException(404, "This download link has expired. Start the download again.")
    target = catalog.Target.of(_repo_or_404(job["repo_id"], db))
    archive, paths, single = job["archive"], job["paths"], job["single"]
    windows = "windows" in request.headers.get("user-agent", "").lower()
    loop = asyncio.get_running_loop()
    conn = await _connect(target)
    gate = repo_gate(target.repo_id)
    await gate.acquire_read()
    try:
        first = await downloads.RemoteStream.open(
            conn,
            borg.cat_cmd(target.path, archive, single["path"]) if single
            else borg.export_tar_cmd(target.path, archive, paths),
            target.env,
        )
    except BaseException:
        conn.close()
        await gate.release_read()
        raise

    def open_tar(more: list[str] | None) -> downloads.RemoteStream:
        if more is None:
            return first
        command = borg.export_tar_cmd(target.path, archive, more)
        return asyncio.run_coroutine_threadsafe(
            downloads.RemoteStream.open(conn, command, target.env), loop
        ).result()

    def stream():
        try:
            if single:
                yield from downloads.raw_chunks(first)
            else:
                yield from downloads.zip_chunks(open_tar, borg.common_parent(paths), windows)
        except (tarfile.TarError, RuntimeError, OSError) as exc:
            downloads.log.warning("Download from %s stopped: %s", archive, exc)
            raise

    async def body():
        # Closing the connection ends borg when the user cancels a download.
        chunks = stream()
        try:
            while (chunk := await asyncio.to_thread(next, chunks, None)) is not None:
                if chunk:
                    yield chunk
        finally:
            conn.close()
            # Not awaited: this may run while the request is being cancelled.
            _background(gate.release_read())

    ascii_name = re.sub(r'[^\x20-\x7e]|["\\]', "_", job["filename"])
    headers = {
        "Content-Disposition": f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(job['filename'])}",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
        # Stops reverse proxies from buffering the whole file first.
        "X-Accel-Buffering": "no",
    }
    if single and single["size"]:
        headers["Content-Length"] = str(single["size"])
    media = "application/octet-stream" if single else "application/zip"
    return StreamingResponse(body(), media_type=media, headers=headers)


# -- lists and browsing ------------------------------------------------------

@router.get("/{repo_id}")
async def list_archives(repo_id: int, cached: bool = False, db: Session = Depends(get_db)):
    """All backups, oldest first. If the computer can't be reached, the last
    known list is returned with `offline` set."""
    target = catalog.Target.of(_repo_or_404(repo_id, db))
    saved = catalog.saved_archives(repo_id)
    offline = None
    if cached and saved:
        archives, fetched = saved["archives"], saved["fetched_at"]
    else:
        try:
            archives, fetched = await catalog.fetch_archives(target), time.time()
        except (SSHError, HostKeyMismatch) as exc:
            if not saved:
                raise HTTPException(502, str(exc)) from exc
            archives, fetched, offline = saved["archives"], saved["fetched_at"], str(exc)
    return {
        "archives": [{**a, "index": catalog.status(repo_id, a["id"])["state"]} for a in archives],
        "fetched_at": fetched,
        "offline": offline,
    }


@router.get("/{repo_id}/versions", response_class=SafeJSON)
async def versions(repo_id: int, path: str, db: Session = Depends(get_db)):
    """How one file or folder looked in every backup that is ready to browse."""
    _repo_or_404(repo_id, db)
    archives = (catalog.saved_archives(repo_id) or {}).get("archives", [])

    def look_up():
        found, missing_index, previous = [], [], None
        for archive in archives:
            if not catalog.is_indexed(repo_id, archive["id"]):
                missing_index.append(archive["name"])
                continue
            with catalog.open_index(repo_id, archive["id"]) as index:
                entry = index.get(path)
            state = (entry["size"], entry["mtime"]) if entry else None
            found.append({
                "archive": archive["name"], "time": archive["time"], "entry": entry,
                "changed": bool(entry) and state != previous,
            })
            previous = state
        return {"versions": found, "not_ready": missing_index}

    return SafeJSON(await asyncio.to_thread(look_up))


@router.get("/{repo_id}/restore-places")
async def restore_places(repo_id: int, db: Session = Depends(get_db)):
    """Desktop, Documents and similar folders on the backed-up computer."""
    repo = _repo_or_404(repo_id, db)
    target = catalog.Target.of(repo)
    conn = await _connect(target)
    try:
        result = await run_command(conn, borg.RESTORE_PLACES_SCRIPT)
    except SSHError as exc:
        raise HTTPException(502, str(exc)) from exc
    finally:
        conn.close()
    return {"server": repo.server.name, **borg.parse_restore_places(result.stdout)}


@router.get("/{repo_id}/{archive_name}/info")
async def archive_info(repo_id: int, archive_name: str, db: Session = Depends(get_db)):
    target = catalog.Target.of(_repo_or_404(repo_id, db))
    conn = await _connect(target)
    try:
        result = await run_command(
            conn, borg.archive_info_cmd(target.path, archive_name), env=target.env, timeout=120
        )
    except SSHError as exc:
        raise HTTPException(502, str(exc)) from exc
    finally:
        conn.close()
    if result.exit_status not in (0, 1):
        raise HTTPException(502, f"borg info failed:\n{result.stderr[-2000:]}")
    try:
        archives = json.loads(result.stdout).get("archives", [])
    except json.JSONDecodeError:
        archives = []
    return archives[0] if archives else {}


@router.get("/{repo_id}/{archive_name}/index")
async def index_status(repo_id: int, archive_name: str, db: Session = Depends(get_db)):
    target = catalog.Target.of(_repo_or_404(repo_id, db))
    archive = await _archive_or_404(target, archive_name)
    return catalog.status(repo_id, archive["id"])


@router.post("/{repo_id}/{archive_name}/index")
async def index_archive(repo_id: int, archive_name: str, db: Session = Depends(get_db)):
    """Get a backup ready to browse. Safe to call more than once."""
    target = catalog.Target.of(_repo_or_404(repo_id, db))
    archive = await _archive_or_404(target, archive_name)
    return catalog.ensure_index(target, archive, _expected_entries(repo_id, archive_name, db))


@router.get("/{repo_id}/{archive_name}/files", response_class=SafeJSON)
async def files(
    repo_id: int, archive_name: str, path: str = "", q: str = "",
    sort: str = Query("name", pattern="^(name|size|mtime)$"), desc: bool = False,
    offset: int = Query(0, ge=0), limit: int = Query(500, ge=1, le=2000),
    db: Session = Depends(get_db),
):
    """One folder of a backup. Starts indexing the backup if needed; until that
    is done, what has been read so far is returned."""
    target = catalog.Target.of(_repo_or_404(repo_id, db))
    archive = await _archive_or_404(target, archive_name)
    index_state = catalog.ensure_index(target, archive, _expected_entries(repo_id, archive_name, db))

    def look_up():
        index = catalog.open_index(repo_id, archive["id"])
        if not index:
            return None
        with index:
            return index.children(path, sort, desc, q, offset, limit)

    result = await asyncio.to_thread(look_up)
    if result is None:
        if index_state["state"] == "ready":
            raise HTTPException(404, "This folder does not exist in the chosen backup.")
        result = {"path": clean_path(path), "total": 0, "entries": []}
    return SafeJSON({**result, "index": index_state})


@router.get("/{repo_id}/{archive_name}/search", response_class=SafeJSON)
async def search(
    repo_id: int, archive_name: str, q: str = Query(min_length=2), path: str = "",
    limit: int = Query(200, ge=1, le=1000), db: Session = Depends(get_db),
):
    """Find files by name anywhere in a backup. `*` and `?` are wildcards."""
    target = catalog.Target.of(_repo_or_404(repo_id, db))
    archive = await _archive_or_404(target, archive_name)
    index_state = catalog.ensure_index(target, archive, _expected_entries(repo_id, archive_name, db))

    def look_up():
        index = catalog.open_index(repo_id, archive["id"])
        if not index:
            return {"entries": [], "more": False}
        with index:
            return index.search(q, path, limit)

    return SafeJSON({**await asyncio.to_thread(look_up), "index": index_state})


@router.get("/{repo_id}/{archive_name}/contents", response_class=SafeJSON, deprecated=True)
async def contents(repo_id: int, archive_name: str, prefix: str = "", db: Session = Depends(get_db)):
    """The folder listing from before 0.4, kept for RIOT. Use /files instead."""
    target = catalog.Target.of(_repo_or_404(repo_id, db))
    archive = await _archive_or_404(target, archive_name)
    if catalog.is_indexed(repo_id, archive["id"]):
        def look_up():
            with catalog.open_index(repo_id, archive["id"]) as index:
                return index.children(prefix, limit=20_000) or {"entries": [], "total": 0}

        found = await asyncio.to_thread(look_up)
        entries, truncated = found["entries"], found["total"] > len(found["entries"])
    else:
        conn = await _connect(target)
        try:
            result = await run_command(
                conn, borg.list_contents_cmd(target.path, archive_name, clean_path(prefix)) + " | head -2000",
                env=target.env, timeout=300,
            )
        except SSHError as exc:
            raise HTTPException(502, str(exc)) from exc
        finally:
            conn.close()
        entries = borg.parse_json_lines(result.stdout)
        truncated = len(entries) >= 2000
    keys = ("path", "type", "size", "mtime")
    return SafeJSON({"entries": [{k: e.get(k) for k in keys} for e in entries], "truncated": truncated})


class DownloadIn(BaseModel):
    paths: list[str] = Field(min_length=1)


@router.post("/{repo_id}/{archive_name}/download")
async def prepare_download(
    body: DownloadIn, repo_id: int, archive_name: str,
    user: User = Depends(current_user), db: Session = Depends(get_db),
):
    """Exchange a selection for a one-time download link."""
    repo = _repo_or_404(repo_id, db)
    target = catalog.Target.of(repo)
    archive = await _archive_or_404(target, archive_name)
    paths = _selection(body.paths)
    if not paths:
        raise HTTPException(422, "Nothing selected")

    single = None
    if len(paths) == 1:
        if not catalog.is_indexed(repo_id, archive["id"]):
            raise HTTPException(409, "This backup is still being prepared. Try again in a moment.")

        def look_up():
            with catalog.open_index(repo_id, archive["id"]) as index:
                entry = index.get(paths[0])
                if entry and entry["type"] == "h" and entry["link"]:
                    entry = index.get(entry["link"])  # the data is stored with the first name
                return entry

        entry = await asyncio.to_thread(look_up)
        if not entry:
            raise HTTPException(404, "This file is not in the chosen backup.")
        if entry["type"] == "-":
            single = {"path": entry["path"], "size": entry["size"]}
    leaf = paths[0].rpartition("/")[2] if len(paths) == 1 else f"{repo.name} files"
    day = (archive.get("time") or "")[:10]
    filename = leaf if single else f"{leaf} {day}.zip".replace(" .zip", ".zip")

    now = time.monotonic()
    for old in [t for t, job in _tickets.items() if job["expires"] < now]:
        _tickets.pop(old, None)
    ticket = secrets.token_urlsafe(24)
    _tickets[ticket] = {
        "repo_id": repo_id, "archive": archive_name, "paths": paths, "single": single,
        "filename": filename, "user_id": user.id, "expires": now + TICKET_SECONDS,
    }
    audit(db, user.username, "files_downloaded", f"{repo.name}::{archive_name} ({_summary(paths)})")
    return {"url": f"/api/archives/download/{ticket}", "filename": filename}


def _summary(paths: list[str]) -> str:
    shown = ", ".join(paths[:3])
    return shown + (f" and {len(paths) - 3} more" if len(paths) > 3 else "")


class RestoreIn(BaseModel):
    paths: list[str] = Field(default_factory=list)  # empty = entire archive
    dest_dir: str = Field(min_length=1)
    dry_run: bool = False
    # Create a new folder with this name inside dest_dir. Never reuses one.
    new_folder: str | None = Field(default=None, max_length=200)
    # False puts the chosen items directly in the folder, without the
    # home/user/... folders above them.
    keep_structure: bool = True


@router.post("/{repo_id}/{archive_name}/restore")
async def restore(
    body: RestoreIn,
    repo_id: int,
    archive_name: str,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Restore into dest_dir on the repository's server."""
    repo = _repo_or_404(repo_id, db)
    paths = _selection(body.paths)
    folder = (body.new_folder or "").strip() or None
    if folder and ("/" in folder or folder in (".", "..") or "\x00" in folder or "\n" in folder):
        raise HTTPException(422, "The folder name can't contain a slash.")
    if not re.match(r"^(/|~(/|$))", body.dest_dir) or "\x00" in body.dest_dir or "\n" in body.dest_dir:
        raise HTTPException(422, "The destination must be a full path, such as /home/you/Desktop.")
    if not body.keep_structure and not folder:
        # Without the parent folders, files could land on top of existing ones.
        raise HTTPException(422, "Choose a new folder name to restore without the original folder structure.")
    strip = 0 if body.keep_structure or not paths else len([p for p in borg.common_parent(paths).split("/") if p])
    run = JobRun(
        repository_id=repo.id,
        kind="restore",
        trigger="manual",
        archive_name=archive_name,
        options={
            "archive": archive_name, "paths": paths, "dest_dir": body.dest_dir,
            "new_folder": folder, "strip": strip, "dry_run": body.dry_run,
        },
    )
    db.add(run)
    db.commit()
    audit(
        db, user.username, "restore_started",
        f"{repo.name}::{archive_name} -> {body.dest_dir}{'/' + folder if folder else ''} ({len(paths) or 'all'} paths)",
    )
    runner.start_run(run.id)
    return {"ok": True, "run_id": run.id}


@router.delete("/{repo_id}/{archive_name}")
async def delete_archive(
    repo_id: int, archive_name: str, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    repo = _repo_or_404(repo_id, db)
    target = catalog.Target.of(repo)
    conn = await _connect(target)
    try:
        async with repo_gate(repo_id).write():
            result = await run_command(
                conn, borg.delete_archive_cmd(target.path, archive_name), env=target.env, timeout=600
            )
    except SSHError as exc:
        raise HTTPException(502, str(exc)) from exc
    finally:
        conn.close()
    if result.exit_status not in (0, 1):
        raise HTTPException(502, f"borg delete failed:\n{result.stderr[-2000:]}")
    audit(db, user.username, "archive_deleted", f"{repo.name}::{archive_name}")
    return {"ok": True}
