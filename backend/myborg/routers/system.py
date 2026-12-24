"""System info, update checks, and one-click self-updates.

Update sources (checked in order):
  1. GitHub releases for JoshuaMGoth/myborg (tag tarball via codeload)
  2. Optional feed URL stored in settings key 'update_feed' — e.g. a static
     latest.json hosted on your own server for private/LAN updates.

The work is done by myborg/updater.py in a separate systemd unit, because it
restarts this service. Its progress is in DATA_DIR/update-status.json.
"""

from __future__ import annotations

import json
import logging
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import __version__, config, updater
from ..audit import audit
from ..db import get_db
from ..models import JobRun, Setting, User
from ..security import current_user

log = logging.getLogger("myborg.system")

router = APIRouter(prefix="/api/system", tags=["system"], dependencies=[Depends(current_user)])

GITHUB_REPO = "JoshuaMGoth/myborg"
GITHUB_API = f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest"
GITHUB_TARBALL = "https://codeload.github.com/{repo}/tar.gz/refs/tags/{tag}"

_check_cache: dict = {"at": 0.0, "data": None}
CACHE_TTL = 600  # seconds


def _fetch_json(url: str, timeout: int = 10) -> dict | None:
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "myborg-updater", "Accept": "application/json"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return json.loads(resp.read().decode())
    except Exception as exc:  # noqa: BLE001
        log.info("update check fetch failed for %s: %s", url, exc)
        return None


def _parse_version(v: str) -> tuple:
    parts = []
    for p in v.lstrip("v").split("."):
        num = ""
        for ch in p:
            if ch.isdigit():
                num += ch
            else:
                break
        parts.append(int(num) if num else 0)
    return tuple(parts)


def _feed_url(db: Session) -> str | None:
    row = db.get(Setting, "update_feed")
    return row.value.get("url") if row else None


def _check_updates(db: Session) -> dict:
    now = time.time()
    if _check_cache["data"] and now - _check_cache["at"] < CACHE_TTL:
        return _check_cache["data"]

    latest: dict | None = None
    source = None

    rel = _fetch_json(GITHUB_API)
    if rel and rel.get("tag_name"):
        latest = {
            "version": rel["tag_name"].lstrip("v"),
            "tarball": GITHUB_TARBALL.format(repo=GITHUB_REPO, tag=rel["tag_name"]),
            "notes": rel.get("body", "")[:2000],
            "published_at": rel.get("published_at"),
            "html_url": rel.get("html_url"),
        }
        source = "github"

    feed = _feed_url(db)
    if feed:
        data = _fetch_json(feed)
        if data and data.get("version") and data.get("url"):
            # Prefer whichever reports the newer version.
            if not latest or _parse_version(data["version"]) > _parse_version(latest["version"]):
                latest = {
                    "version": data["version"],
                    "tarball": data["url"],
                    "sha256": data.get("sha256"),
                    "notes": data.get("notes", ""),
                    "published_at": data.get("published_at"),
                    "html_url": data.get("html_url"),
                }
                source = "feed"

    result = {
        "current": __version__,
        "latest": latest["version"] if latest else None,
        "update_available": bool(latest and _parse_version(latest["version"]) > _parse_version(__version__)),
        "source": source,
        "release": latest,
        "checked_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    }
    _check_cache["at"] = now
    _check_cache["data"] = result
    return result


@router.get("/info")
def system_info(db: Session = Depends(get_db)):
    info = _check_updates(db)
    return {
        "version": __version__,
        "install": _update_method(),
        "update": info,
        "branding": {
            "name": "My Borg",
            "vendor": "Joshua Goth Software",
            "homepage": "https://joshuagoth.com",
            "github": f"https://github.com/{GITHUB_REPO}",
            "website": "https://myborg.joshuagoth.com",
            "license": "MIT",
        },
    }


@router.post("/update/check")
def update_check(user: User = Depends(current_user), db: Session = Depends(get_db)):
    _check_cache["at"] = 0.0
    info = _check_updates(db)
    audit(db, user.username, "update_check", f"current={info['current']} latest={info['latest']}")
    return info


def _install_root() -> Path | None:
    """Folder holding backend/ and venv/. The code itself may be imported from
    site-packages, so the venv is what identifies the installation."""
    root = Path(sys.prefix).parent
    return root if sys.prefix != sys.base_prefix and (root / "backend/pyproject.toml").is_file() else None


def _service_name() -> str | None:
    try:
        match = re.search(r"/([^/\n]+\.service)\s*$", Path("/proc/self/cgroup").read_text())
    except OSError:
        return None
    return match.group(1) if match else None


def _port() -> int:
    if "--port" in sys.argv[:-1]:
        return int(sys.argv[sys.argv.index("--port") + 1])
    return config.PORT


def _update_method() -> dict:
    """Whether this installation can update itself, and what to do if not."""
    if Path("/.dockerenv").exists() or Path("/run/.containerenv").exists():
        return {"method": "docker", "command": "git pull && docker compose -f docker/docker-compose.yml up -d --build"}
    if _install_root() and _service_name() and shutil.which("systemd-run") and os.geteuid() == 0:
        return {"method": "button", "command": None}
    return {"method": "manual",
            "command": f"curl -fsSL https://raw.githubusercontent.com/{GITHUB_REPO}/main/install.sh | sudo bash"}


def _update_status() -> dict:
    try:
        status = json.loads((config.DATA_DIR / "update-status.json").read_text())
    except (OSError, ValueError):
        return {"state": "none"}
    # A power cut can leave "running" behind; no update takes this long.
    if status.get("state") == "running" and time.time() - status.get("at", 0) > 1200:
        status |= {"state": "failed", "message": "The update stopped before it finished."}
    return status


@router.get("/update/status")
def update_status():
    log_file = config.DATA_DIR / "update.log"
    try:
        tail = log_file.read_text(errors="replace")[-4000:]
    except OSError:
        tail = ""
    return {**_update_status(), "running_version": __version__, "log": tail}


@router.post("/update")
def apply_update(user: User = Depends(current_user), db: Session = Depends(get_db)):
    info = _check_updates(db)
    release = info.get("release")
    if not release:
        raise HTTPException(409, "No update source available (GitHub unreachable and no feed configured)")
    if not info["update_available"]:
        raise HTTPException(409, f"Already up to date (v{info['current']})")
    how = _update_method()
    if how["method"] != "button":
        raise HTTPException(409, f"This installation can't update itself. Run this on the server instead:\n{how['command']}")
    if _update_status()["state"] == "running":
        raise HTTPException(409, "An update is already in progress.")
    active = db.execute(select(JobRun.id).where(JobRun.status.in_(("queued", "running")))).first()
    if active:
        raise HTTPException(409, "A backup or restore is running, and updating would interrupt it. Try again when it has finished.")

    # The updater replaces the code it came from, so it runs from a copy.
    script = config.DATA_DIR / "updater.py"
    shutil.copyfile(Path(updater.__file__), script)
    log_file = config.DATA_DIR / "update.log"
    log_file.write_text("")
    (config.DATA_DIR / "update-status.json").write_text(json.dumps({
        "state": "running", "message": "Starting", "from": info["current"], "to": release["version"], "at": time.time(),
    }))
    command = [
        # A unit of its own: restarting this service would otherwise kill it.
        "systemd-run", "--collect", "--quiet", "--unit", f"myborg-update-{int(time.time())}",
        "-p", f"StandardOutput=append:{log_file}", "-p", f"StandardError=append:{log_file}",
        sys.executable, str(script), "--root", str(_install_root()), "--data", str(config.DATA_DIR),
        "--service", _service_name(), "--port", str(_port()),
        "--version", release["version"], "--tarball", release["tarball"],
    ]
    if release.get("sha256"):
        command += ["--sha256", release["sha256"]]
    started = subprocess.run(command, capture_output=True, text=True, timeout=30)
    if started.returncode:
        (config.DATA_DIR / "update-status.json").unlink(missing_ok=True)
        raise HTTPException(500, f"The update could not be started: {started.stderr.strip()[-500:]}")
    audit(db, user.username, "update_started", f"{info['current']} -> {release['version']} ({info['source']})")
    return {"ok": True, "from": info["current"], "to": release["version"]}


class FeedIn(BaseModel):
    url: str | None = None


@router.get("/update-feed")
def get_feed(db: Session = Depends(get_db)):
    row = db.get(Setting, "update_feed")
    return {"url": row.value.get("url") if row else None}


@router.put("/update-feed")
def put_feed(body: FeedIn, user: User = Depends(current_user), db: Session = Depends(get_db)):
    if body.url:
        row = db.get(Setting, "update_feed")
        if row:
            row.value = {"url": body.url}
        else:
            db.add(Setting(key="update_feed", value={"url": body.url}))
    else:
        row = db.get(Setting, "update_feed")
        if row:
            db.delete(row)
    db.commit()
    _check_cache["at"] = 0.0
    audit(db, user.username, "update_feed_set", body.url or "(cleared)")
    return {"ok": True, "url": body.url}
