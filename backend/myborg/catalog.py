"""Keeps the list of archives and their file indexes for each repository.

Everything here is a cache in DATA_DIR/index. It also means backups can still
be browsed while the backed-up computer is switched off.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import shutil
import time
import zlib
from dataclasses import dataclass, field
from pathlib import Path

from . import borg, config
from .archive_index import ArchiveIndex, IndexBuilder
from .gate import repo_gate
from .sshconn import HostKeyMismatch, SSHError, connect, run_command, wrap_command

log = logging.getLogger("myborg.catalog")

_ID_RE = re.compile(r"^[0-9a-f]{16,64}$")
_READ_SIZE = 256 * 1024


@dataclass
class Target:
    """What is needed to reach a repository, detached from the database."""

    repo_id: int
    path: str
    host: str
    port: int
    username: str
    fingerprint: str | None
    env: dict[str, str] = field(repr=False)

    @classmethod
    def of(cls, repo) -> Target:
        from .runner import _borg_env

        s = repo.server
        return cls(repo.id, repo.path, s.host, s.port, s.username, s.host_key_fingerprint, _borg_env(repo))

    async def connect(self):
        conn, _ = await connect(self.host, self.port, self.username, self.fingerprint)
        return conn


@dataclass
class IndexJob:
    state: str = "waiting"  # waiting | indexing | failed
    entries: int = 0
    expected: int | None = None
    error: str = ""
    task: asyncio.Task | None = field(default=None, repr=False)


_jobs: dict[tuple[int, str], IndexJob] = {}
# One at a time: indexing is disk- and CPU-heavy on small hosts.
_one_at_a_time: asyncio.Semaphore | None = None


def _dir(repo_id: int) -> Path:
    return config.INDEX_DIR / str(int(repo_id))


def _file(repo_id: int, archive_id: str) -> Path:
    if not _ID_RE.match(archive_id):
        raise ValueError("Invalid archive id")
    return _dir(repo_id) / f"{archive_id}.db"


# -- archive list ------------------------------------------------------------

def saved_archives(repo_id: int) -> dict | None:
    try:
        return json.loads((_dir(repo_id) / "archives.json").read_text())
    except (OSError, ValueError):
        return None


async def fetch_archives(target: Target) -> list[dict]:
    """Read the archive list from the repository and remember it."""
    conn = await target.connect()
    try:
        async with repo_gate(target.repo_id).read():
            result = await run_command(conn, borg.list_archives_cmd(target.path), env=target.env, timeout=120)
    finally:
        conn.close()
    if result.exit_status not in (0, 1):
        raise SSHError(f"borg list failed:\n{result.stderr[-2000:]}")
    archives = borg.parse_archives_list(result.stdout)
    folder = _dir(target.repo_id)
    folder.mkdir(parents=True, exist_ok=True)
    tmp = folder / "archives.json.tmp"
    tmp.write_text(json.dumps({"fetched_at": time.time(), "archives": archives}))
    tmp.replace(folder / "archives.json")
    keep = {a["id"] for a in archives}
    for path in folder.glob("*.db"):
        if path.stem not in keep:
            path.unlink(missing_ok=True)
    return archives


async def find_archive(target: Target, name: str) -> dict | None:
    saved = saved_archives(target.repo_id)
    for archive in (saved or {}).get("archives", []):
        if archive["name"] == name:
            return archive
    return next((a for a in await fetch_archives(target) if a["name"] == name), None)


def forget_repo(repo_id: int) -> None:
    shutil.rmtree(_dir(repo_id), ignore_errors=True)


# -- indexes -----------------------------------------------------------------

def is_indexed(repo_id: int, archive_id: str) -> bool:
    return _file(repo_id, archive_id).exists()


def status(repo_id: int, archive_id: str) -> dict:
    if is_indexed(repo_id, archive_id):
        return {"state": "ready"}
    job = _jobs.get((repo_id, archive_id))
    if not job:
        return {"state": "none"}
    return {"state": job.state, "entries": job.entries, "expected": job.expected, "error": job.error}


def open_index(repo_id: int, archive_id: str) -> ArchiveIndex | None:
    """Open a finished index, or the part that has been built so far."""
    final = _file(repo_id, archive_id)
    if final.exists():
        final.touch()  # most recently used
        return ArchiveIndex(final)
    job = _jobs.get((repo_id, archive_id))
    partial = final.with_suffix(".part")
    if job and job.state == "indexing" and job.entries and partial.exists():
        return ArchiveIndex(partial)
    return None


def ensure_index(target: Target, archive: dict, expected: int | None = None) -> dict:
    """Start indexing in the background unless it is done or under way."""
    key = (target.repo_id, archive["id"])
    if is_indexed(*key):
        return {"state": "ready"}
    job = _jobs.get(key)
    if not job or job.state == "failed":
        job = IndexJob(expected=expected)
        _jobs[key] = job
        job.task = asyncio.get_running_loop().create_task(_index(target, archive, job))
    return status(*key)


async def _index(target: Target, archive: dict, job: IndexJob) -> None:
    global _one_at_a_time
    if _one_at_a_time is None:
        _one_at_a_time = asyncio.Semaphore(1)
    key = (target.repo_id, archive["id"])
    try:
        async with _one_at_a_time, repo_gate(target.repo_id).read():
            job.state = "indexing"
            started = time.monotonic()
            await _build(target, archive, job)
        log.info("Indexed %s: %d entries in %.0fs", archive["name"], job.entries, time.monotonic() - started)
        _jobs.pop(key, None)
        await asyncio.to_thread(evict, _file(*key))
    except asyncio.CancelledError:
        _jobs.pop(key, None)
        raise
    except (SSHError, HostKeyMismatch) as exc:
        job.state, job.error = "failed", str(exc)
    except Exception as exc:  # noqa: BLE001 - shown to the user, must not vanish
        log.exception("Indexing %s failed", archive["name"])
        job.state, job.error = "failed", f"{type(exc).__name__}: {exc}"


async def _build(target: Target, archive: dict, job: IndexJob) -> None:
    final = _file(*(target.repo_id, archive["id"]))
    final.parent.mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(final.parent).free < 200 * 1024 * 1024:
        raise SSHError("The My Borg server has less than 200 MB of free disk space, so this backup can't be indexed.")
    conn = await target.connect()
    builder = None
    stderr = bytearray()
    try:
        command, stdin = wrap_command(borg.index_cmd(target.path, archive["name"]), target.env)
        process = await conn.create_process(command, encoding=None)
        process.stdin.write(stdin.encode())
        process.stdin.write_eof()

        async def drain() -> None:
            while chunk := await process.stderr.read(65536):
                stderr.extend(chunk)
                del stderr[:-4000]

        drained = asyncio.create_task(drain())
        builder = await asyncio.to_thread(IndexBuilder, final.with_suffix(".part"))
        unzip = zlib.decompressobj(31)
        rest, exit_code = b"", None

        def consume(chunk: bytes) -> None:
            nonlocal rest, exit_code
            *lines, rest = (rest + unzip.decompress(chunk)).split(b"\n")
            builder.add_lines(lines)
            for line in lines[-2:]:
                if line.startswith(borg.INDEX_END):
                    exit_code = int(line[len(borg.INDEX_END):])
            job.entries = builder.entries

        while chunk := await process.stdout.read(_READ_SIZE):
            await asyncio.to_thread(consume, chunk)
        await drained
        if exit_code not in (0, 1):
            detail = stderr.decode("utf-8", "replace").strip()
            raise SSHError(f"Borg could not read this backup:\n{detail or 'the connection ended early'}")
        await asyncio.to_thread(builder.finish, final)
        builder = None
    finally:
        conn.close()
        if builder:
            await asyncio.to_thread(builder.abort)


def evict(keep: Path | None = None) -> None:
    """Delete the least recently used indexes when they take too much space."""
    files = sorted(config.INDEX_DIR.glob("*/*.db"), key=lambda p: p.stat().st_mtime)
    used = sum(p.stat().st_size for p in files)
    free = shutil.disk_usage(config.INDEX_DIR).free
    limit = min(config.INDEX_MAX_MB * 1024 * 1024, (used + free) // 2)
    for path in files:
        if used <= limit:
            break
        if path != keep:
            used -= path.stat().st_size
            path.unlink(missing_ok=True)


def cleanup_partial() -> None:
    """Remove what an interrupted run left behind. Called at startup."""
    if config.INDEX_DIR.is_dir():
        for path in config.INDEX_DIR.glob("*/*.part*"):
            path.unlink(missing_ok=True)


async def shutdown() -> None:
    tasks = [job.task for job in _jobs.values() if job.task and not job.task.done()]
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
