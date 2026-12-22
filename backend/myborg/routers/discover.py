"""Discovery: scan managed servers for existing Borg repositories and
externally-scheduled Borg jobs (cron / systemd), import them into My Borg,
and disable the external schedules once imported.

Nothing here deletes data — "disable" only comments out cron lines or stops
systemd timers so My Borg becomes the single scheduler.
"""

from __future__ import annotations

import re
import shlex
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import borg, scheduler
from ..audit import audit
from ..db import get_db
from ..models import BackupJob, Repository, Server, User, utcnow
from ..security import current_user
from ..sshconn import HostKeyMismatch, SSHError, connect, run_command, shell_quote

router = APIRouter(prefix="/api/discover", tags=["discover"], dependencies=[Depends(current_user)])

MAX_REPOS_SCANNED = 25

# Bounded repo search: index.*/hints.* files mark Borg 1.x repositories.
# Pruned trees keep the scan fast on large servers.
FIND_REPOS_CMD = r"""
timeout 90 find / -xdev \
  \( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path /snap \
     -o -path /var/lib/docker -o -path /var/lib/containerd -o -path /var/lib/lxc \
     -o -path /var/lib/vz -o -path /usr -o -path /boot -o -path /opt/myborg \) -prune \
  -o -type f \( -name 'index.*' -o -name 'hints.*' \) -print 2>/dev/null
"""

CRON_VARS = {
    "@reboot": None,
    "@yearly": "0 0 1 1 *",
    "@annually": "0 0 1 1 *",
    "@monthly": "0 0 1 * *",
    "@weekly": "0 0 * * 0",
    "@daily": "0 0 * * *",
    "@midnight": "0 0 * * *",
    "@hourly": "0 * * * *",
}


def _repo_dirs_from_find(output: str) -> list[str]:
    dirs = []
    for line in output.splitlines():
        d = line.rsplit("/", 1)[0]
        if d not in dirs:
            dirs.append(d)
    return dirs


def _looks_like_repo(script_check: str) -> bool:
    return bool(script_check.strip())


def _parse_cron_line(line: str, has_user_field: bool) -> dict | None:
    """Parse a cron line containing 'borg'. system crontab/cron.d files have a
    username field after the 5 time fields; user crontabs do not."""
    line = line.strip()
    if not line or line.startswith("#") or "borg" not in line:
        return None
    try:
        parts = shlex.split(line)
    except ValueError:
        parts = line.split()
    if not parts:
        return None
    if parts[0].startswith("@"):
        schedule = CRON_VARS.get(parts[0].lower())
        cmd_parts = parts[1:]
    else:
        if len(parts) < 6:
            return None
        schedule = " ".join(parts[:5])
        rest = parts[5:]
        if has_user_field and rest:
            user, cmd_parts = rest[0], rest[1:]
        else:
            user, cmd_parts = None, rest
    command = " ".join(cmd_parts)
    if "borg" not in command:
        return None
    return {"schedule": schedule, "command": command, "cron_user": user}


def _parse_borg_args(command: str) -> dict:
    """Best-effort extraction of repo path, sources and excludes from a borg command."""
    out = {"repo_path": None, "archive": None, "source_paths": [], "excludes": []}
    try:
        tokens = shlex.split(command)
    except ValueError:
        tokens = command.split()
    i = 0
    while i < len(tokens):
        t = tokens[i]
        if t == "--exclude" and i + 1 < len(tokens):
            out["excludes"].append(tokens[i + 1])
            i += 2
            continue
        if "::" in t and out["repo_path"] is None:
            repo, _, archive = t.partition("::")
            # repo may be 'borg create ... <repo>::<arch>' — repo itself may
            # contain no spaces; take it as-is.
            out["repo_path"] = repo
            out["archive"] = archive or None
            i += 1
            continue
        if t in ("create", "backup", "prune", "check", "compact", "delete", "list", "info", "extract"):
            i += 1
            continue
        if t.startswith("-"):
            i += 1
            continue
        if out["repo_path"] is None and (":" in t or t.startswith("/")):
            out["repo_path"] = t
            i += 1
            continue
        if out["repo_path"] is not None and not t.startswith("-"):
            out["source_paths"].append(t)
        i += 1
    # Drop the repo token itself if it leaked into sources.
    out["source_paths"] = [s for s in out["source_paths"] if s != out["repo_path"]]
    return out


SCAN_SCRIPT = r"""
set -u
echo '===REPOS==='
timeout 90 find / -xdev \
  \( -path /proc -o -path /sys -o -path /dev -o -path /run -o -path /snap \
     -o -path /var/lib/docker -o -path /var/lib/containerd -o -path /var/lib/lxc \
     -o -path /var/lib/vz -o -path /usr -o -path /boot -o -path /opt/myborg \) -prune \
  -o -type f \( -name 'index.*' -o -name 'hints.*' \) -print 2>/dev/null \
| while read -r f; do d=$(dirname "$f"); echo "$d"; done | sort -u | head -40 | while read -r d; do
    if [ -f "$d/config" ] && [ -d "$d/data" ]; then
      n=$(timeout 20 borg list "$d" 2>/dev/null | grep -c . || true)
      echo "REPO|$d|${n:-?}"
    fi
  done
echo '===CRON==='
{ echo 'CRONFILE|crontab:root'; crontab -l 2>/dev/null; \
  echo 'CRONFILE|/etc/crontab'; cat /etc/crontab 2>/dev/null; \
  for f in /etc/cron.d/*; do [ -f "$f" ] && { echo "CRONFILE|$f"; cat "$f"; }; done; } \
| awk '{ if ($0 ~ /^CRONFILE\|/) { loc=substr($0,10); n=0; print; next } n++; print "CLINE|" loc "|" n "|" $0 }' \
| grep -E 'borg|CRONFILE' || true
echo '===SYSTEMD==='
systemctl list-timers --all --no-legend 2>/dev/null | grep -i borg || true
for u in $(systemctl list-unit-files --no-legend 2>/dev/null | awk '{print $1}' | grep -i borg); do
  echo "UNIT|$u"
done
"""


def _parse_scan(output: str) -> dict:
    repos: list[dict] = []
    jobs: list[dict] = []
    section = None
    for raw in output.splitlines():
        line = raw.rstrip("\n")
        if line == "===REPOS===":
            section = "repos"
            continue
        if line == "===CRON===":
            section = "cron"
            continue
        if line == "===SYSTEMD===":
            section = "systemd"
            continue
        if section == "repos" and line.startswith("REPO|"):
            _, path, count = line.split("|", 2)
            repos.append({"path": path, "archive_count": count})
        elif section == "cron":
            if line.startswith("CRONFILE|"):
                cron_location = line.split("|", 1)[1]
                continue
            if line.startswith("CLINE|"):
                _, location, lineno, text = line.split("|", 3)
                has_user = not location.startswith("crontab:")
                parsed = _parse_cron_line(text, has_user)
                if parsed:
                    parsed.update({
                        "kind": "cron",
                        "location": location,
                        "lineno": int(lineno),
                        "raw": text.strip(),
                    })
                    parsed.update(_parse_borg_args(parsed["command"]))
                    jobs.append(parsed)
        elif section == "systemd":
            if line.startswith("UNIT|"):
                jobs.append({
                    "kind": "systemd",
                    "unit": line.split("|", 1)[1],
                    "command": "",
                    "schedule": None,
                    "raw": line,
                })
            elif line.strip():
                # list-timers output rows mentioning borg
                jobs.append({
                    "kind": "systemd-timer",
                    "command": "",
                    "schedule": line.split()[0] if line.split() else None,
                    "raw": line.strip(),
                })
    return {"repos": repos, "jobs": jobs}


@router.get("/servers/{server_id}/scan")
async def scan_server(server_id: int, db: Session = Depends(get_db)):
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    conn = await _connect(server)
    try:
        result = await run_command(
            conn, f"sh -c {shell_quote(SCAN_SCRIPT)}", timeout=180
        )
        found = _parse_scan(result.stdout)
    finally:
        conn.close()

    registered = {
        (r.server_id, r.path)
        for r in db.execute(select(Repository)).scalars().all()
    }
    for repo in found["repos"]:
        repo["registered"] = (server_id, repo["path"]) in registered
        repo["name"] = repo["path"].rstrip("/").rsplit("/", 1)[-1] or repo["path"]
    return {"server_id": server_id, "server_name": server.name, **found}


class ImportRepoIn(BaseModel):
    path: str = Field(min_length=1, max_length=512)
    name: str | None = None


@router.post("/servers/{server_id}/import-repo", status_code=201)
def import_repo(
    server_id: int,
    body: ImportRepoIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    existing = db.execute(
        select(Repository).where(
            Repository.server_id == server_id, Repository.path == body.path
        )
    ).scalar_one_or_none()
    if existing:
        return {"ok": True, "repository_id": existing.id, "already_registered": True}
    name = body.name or body.path.rstrip("/").rsplit("/", 1)[-1] or "repo"
    repo = Repository(
        server_id=server_id, name=name[:128], path=body.path,
        encryption="none", compression="zstd,3",
    )
    db.add(repo)
    db.commit()
    audit(db, user.username, "repo_imported", f"{server.name}:{body.path}")
    return {"ok": True, "repository_id": repo.id, "already_registered": False}


class ImportJobIn(BaseModel):
    repository_id: int | None = None
    repo_path: str | None = None
    name: str = Field(min_length=1, max_length=128)
    source_paths: list[str] = Field(default_factory=list)
    excludes: list[str] = Field(default_factory=list)
    schedule_cron: str | None = None
    retention: dict | None = None
    disable_external: dict | None = None  # {"kind": "cron"|"systemd", ...}


@router.post("/servers/{server_id}/import-job", status_code=201)
def import_job(
    server_id: int,
    body: ImportJobIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")

    repo = None
    if body.repository_id:
        repo = db.get(Repository, body.repository_id)
        if not repo or repo.server_id != server_id:
            raise HTTPException(404, "Repository not found on this server")
    elif body.repo_path:
        repo = db.execute(
            select(Repository).where(
                Repository.server_id == server_id, Repository.path == body.repo_path
            )
        ).scalar_one_or_none()
        if not repo:
            name = body.repo_path.rstrip("/").rsplit("/", 1)[-1] or "repo"
            repo = Repository(
                server_id=server_id, name=name[:128], path=body.repo_path,
                encryption="none", compression="zstd,3",
            )
            db.add(repo)
            db.flush()
    if not repo:
        raise HTTPException(422, "Provide repository_id or repo_path")

    job = BackupJob(
        repository_id=repo.id,
        name=body.name[:128],
        source_paths=body.source_paths,
        excludes=body.excludes,
        schedule_cron=body.schedule_cron,
        retention=body.retention or {"keep_daily": 7, "keep_weekly": 4, "keep_monthly": 6},
        prune_after_backup=True,
        enabled=True,
    )
    db.add(job)
    db.commit()
    scheduler.sync_job(job)

    # External schedules are NOT disabled here — the client calls
    # /disable-external afterwards so the action is explicit and audited.
    audit(db, user.username, "job_imported", f"{body.name} -> {repo.name}")
    return {
        "ok": True,
        "job_id": job.id,
        "repository_id": repo.id,
        "external_to_disable": body.disable_external,
    }


class DisableIn(BaseModel):
    kind: str = Field(pattern="^(cron|systemd|systemd-timer)$")
    location: str | None = None   # cron file path or 'crontab:<user>'
    lineno: int | None = None
    raw: str | None = None
    unit: str | None = None


def _disable_external(server: Server, spec: dict) -> dict:
    """Disable an external schedule. Cron lines are commented out (with a
    marker); systemd timers are stopped and disabled. Never deletes files."""
    kind = spec.get("kind")
    if kind == "cron":
        location = spec.get("location") or "crontab:root"
        lineno = spec.get("lineno")
        if lineno is None:
            raise HTTPException(422, "cron disable requires lineno")
        if location.startswith("crontab:"):
            user = location.split(":", 1)[1]
            cmd = (
                f"crontab -u {shell_quote(user)} -l 2>/dev/null | "
                f"sed '{lineno}s|^|# [myborg-disabled] |' | crontab -u {shell_quote(user)} -"
            )
        else:
            path = shell_quote(location)
            cmd = (
                f"cp {path} {path}.myborg-bak && "
                f"sed -i '{lineno}s|^|# [myborg-disabled] |' {path}"
            )
        return {"action": "commented", "command": cmd}
    unit = spec.get("unit")
    if not unit:
        raise HTTPException(422, "systemd disable requires unit")
    return {
        "action": "systemctl-disable",
        "command": f"systemctl disable --now {shell_quote(unit)}",
    }


@router.post("/servers/{server_id}/disable-external")
async def disable_external(
    server_id: int,
    body: DisableIn,
    user: User = Depends(current_user),
    db: Session = Depends(get_db),
):
    """Actually execute an external-job disable over SSH."""
    server = db.get(Server, server_id)
    if not server:
        raise HTTPException(404, "Server not found")
    spec = body.model_dump(exclude_none=True)
    plan = _disable_external(server, spec)
    conn = await _connect(server)
    try:
        if plan["action"] == "commented":
            result = await run_command(conn, plan["command"], timeout=30)
        else:
            result = await run_command(
                conn, f"systemctl disable --now {shell_quote(body.unit or '')}", timeout=30
            )
        if result.exit_status != 0:
            raise HTTPException(502, f"disable failed:\n{result.stderr[-1000:]}")
    finally:
        conn.close()
    audit(db, user.username, "external_job_disabled", f"{server.name} {body.kind} {body.raw or body.unit}")
    return {"ok": True}


async def _connect(server: Server):
    try:
        conn, _ = await connect(server.host, server.port, server.username, server.host_key_fingerprint)
        return conn
    except (SSHError, HostKeyMismatch) as exc:
        raise HTTPException(502, str(exc)) from exc
