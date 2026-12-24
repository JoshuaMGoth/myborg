#!/usr/bin/env python3
"""Install a My Borg release over an existing systemd installation.

Used by the Update button and by proxmox/update.sh. It runs as its own process,
outside the My Borg service, because it has to restart that service. Standard
library only, and it is copied elsewhere before it replaces the code.

If the new version does not start, the previous one is put back.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import sqlite3
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
from pathlib import Path

GITHUB_REPO = "JoshuaMGoth/myborg"
# Everything a release may replace. Data, the venv and .git are never touched.
SHIPPED = ("backend", "docker", "docs", "frontend", "proxmox", "website", "install.sh", "LICENSE", "README.md",
           "CHANGELOG.md")
REQUIRED = ("backend/pyproject.toml", "backend/myborg/__init__.py", "backend/myborg/static/index.html")
MIN_FREE = 300 * 1024 * 1024


class UpdateError(Exception):
    pass


def version_in(root: Path) -> str:
    text = (root / "backend/myborg/__init__.py").read_text()
    match = re.search(r'__version__ = "([^"]+)"', text)
    if not match:
        raise UpdateError("The version of this copy of My Borg can't be determined.")
    return match.group(1)


def _get(url: str, timeout: int = 60):
    request = urllib.request.Request(url, headers={"User-Agent": "myborg-updater"})
    return urllib.request.urlopen(request, timeout=timeout)


def latest_release() -> tuple[str, str]:
    with _get(f"https://api.github.com/repos/{GITHUB_REPO}/releases/latest", 20) as response:
        tag = json.load(response)["tag_name"]
    return tag.lstrip("v"), f"https://codeload.github.com/{GITHUB_REPO}/tar.gz/refs/tags/{tag}"


class Updater:
    def __init__(self, args: argparse.Namespace) -> None:
        self.root = Path(args.root).resolve()
        self.data = Path(args.data).resolve()
        self.service = args.service
        self.port = args.port
        self.version = args.version
        self.tarball = args.tarball
        self.sha256 = args.sha256
        self.previous = self.root / ".previous"
        self.pip = self.root / "venv/bin/pip"
        self.old_version = version_in(self.root)
        self.swapped = False

    def report(self, state: str, message: str) -> None:
        print(f"[myborg-update] {message}", flush=True)
        status = self.data / "update-status.json"
        tmp = status.with_suffix(".tmp")
        tmp.write_text(json.dumps({
            "state": state, "message": message, "from": self.old_version, "to": self.version, "at": time.time(),
        }))
        tmp.replace(status)

    def run(self, *command: str, timeout: int = 900) -> None:
        result = subprocess.run(command, capture_output=True, text=True, timeout=timeout)
        output = (result.stdout + result.stderr).strip()
        if output:
            print(output, flush=True)
        if result.returncode:
            raise UpdateError(f"{Path(command[0]).name} failed: {output[-600:] or f'exit code {result.returncode}'}")

    def fetch(self, work: Path) -> Path:
        self.report("running", f"Downloading version {self.version}")
        archive = work / "release.tar.gz"
        digest = hashlib.sha256()
        with _get(self.tarball) as response, open(archive, "wb") as out:
            while chunk := response.read(1 << 20):
                digest.update(chunk)
                out.write(chunk)
        if self.sha256 and digest.hexdigest() != self.sha256.lower():
            raise UpdateError("The download does not match its published checksum, so it was not installed.")
        self.report("running", "Checking the download")
        unpacked = work / "src"
        with tarfile.open(archive) as tar:
            if hasattr(tarfile, "data_filter"):
                tar.extractall(unpacked, filter="data")
            else:
                for member in tar.getmembers():
                    target = (unpacked / member.name).resolve()
                    if not (member.isfile() or member.isdir()) or not target.is_relative_to(unpacked.resolve()):
                        raise UpdateError(f"The download contains an unsafe entry: {member.name}")
                tar.extractall(unpacked)
        folders = [p for p in unpacked.iterdir() if p.is_dir()]
        source = folders[0] if len(folders) == 1 else unpacked
        missing = [name for name in REQUIRED if not (source / name).is_file()]
        if missing:
            raise UpdateError(f"The download is incomplete (missing {', '.join(missing)}).")
        found = version_in(source)
        if found != self.version:
            raise UpdateError(f"Expected version {self.version}, but the download contains {found}.")
        return source

    def save_database(self) -> None:
        database = self.data / "myborg.db"
        if not database.exists():
            return
        folder = self.data / "update-backups"
        folder.mkdir(mode=0o700, exist_ok=True)
        copy = folder / f"myborg-{self.old_version}-{time.strftime('%Y%m%d-%H%M%S')}.db"
        source, target = sqlite3.connect(database), sqlite3.connect(copy)
        with target:
            source.backup(target)
        source.close()
        target.close()
        copy.chmod(0o600)
        for old in sorted(folder.glob("myborg-*.db"), key=lambda p: p.stat().st_mtime)[:-3]:
            old.unlink()

    def swap(self, source: Path) -> None:
        shutil.rmtree(self.previous, ignore_errors=True)
        self.previous.mkdir()
        # A copy, because the running service still uses the original. With it,
        # going back needs neither the internet nor a working pip.
        shutil.copytree(self.root / "venv", self.previous / "venv", symlinks=True)
        self.swapped = True
        for name in SHIPPED:
            if (source / name).exists():
                if (self.root / name).exists():
                    os.rename(self.root / name, self.previous / name)
                shutil.move(source / name, self.root / name)

    def restore_previous(self) -> None:
        for name in (*SHIPPED, "venv"):
            if (self.previous / name).exists():
                current = self.root / name
                if current.is_dir():
                    shutil.rmtree(current)
                elif current.exists():
                    current.unlink()
                os.rename(self.previous / name, current)

    def install(self) -> None:
        self.run(str(self.pip), "install", "--quiet", "--disable-pip-version-check", "--upgrade",
                 str(self.root / "backend"))

    def restart(self, version: str) -> None:
        self.run("systemctl", "restart", self.service, timeout=90)
        running = None
        for _ in range(45):
            time.sleep(1)
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{self.port}/api/health", timeout=3) as response:
                    running = json.load(response).get("version")
                if running == version:
                    return
            except (OSError, ValueError):
                running = None
        subprocess.run(["journalctl", "-u", self.service, "-n", "25", "--no-pager", "-o", "cat"], check=False)
        raise UpdateError(f"Version {version} did not start.")

    def go(self) -> int:
        try:
            if shutil.disk_usage(self.root).free < MIN_FREE:
                raise UpdateError("Not enough free disk space. At least 300 MB is needed.")
            if not self.pip.exists():
                raise UpdateError(f"{self.pip} is missing.")
            # Same disk as the installation, so moving files into place is instant.
            with tempfile.TemporaryDirectory(prefix=".update-", dir=self.root) as work:
                source = self.fetch(Path(work))
                self.report("running", "Saving a copy of the database")
                self.save_database()
                self.report("running", f"Installing version {self.version}")
                self.swap(source)
                self.install()
            self.report("running", "Restarting My Borg")
            self.restart(self.version)
        except Exception as exc:  # noqa: BLE001 - every failure must be reported and undone
            reason = str(exc) or type(exc).__name__
            if not self.swapped:
                self.report("failed", f"{reason} Nothing was changed.")
                return 1
            self.report("running", f"{reason} Going back to version {self.old_version}")
            try:
                self.restore_previous()
                self.restart(self.old_version)
            except Exception as undo:  # noqa: BLE001
                self.report("failed", f"{reason} Going back also failed: {undo}. The previous code is in {self.previous}.")
                return 2
            shutil.rmtree(self.previous, ignore_errors=True)
            self.report("rolled_back", f"{reason} Version {self.old_version} is running again.")
            return 1
        shutil.rmtree(self.previous, ignore_errors=True)
        self.report("success", f"Updated to version {self.version}")
        return 0


def service_settings(service: str) -> tuple[str | None, int | None]:
    """The data folder and port an installed service uses."""
    shown = subprocess.run(["systemctl", "show", service, "-p", "Environment", "-p", "ExecStart"],
                           capture_output=True, text=True).stdout
    data = re.search(r"MYBORG_DATA_DIR=(\S+)", shown)
    port = re.search(r"--port[ =](\d+)", shown) or re.search(r"MYBORG_PORT=(\d+)", shown)
    return data and data.group(1), port and int(port.group(1))


def main() -> int:
    parser = argparse.ArgumentParser(description="Update My Borg to the latest release.")
    parser.add_argument("--root", default="/opt/myborg")
    parser.add_argument("--data", help="default: what the service uses")
    parser.add_argument("--service", default="myborg.service")
    parser.add_argument("--port", type=int, help="default: what the service uses")
    parser.add_argument("--version")
    parser.add_argument("--tarball")
    parser.add_argument("--sha256")
    args = parser.parse_args()
    if os.geteuid() != 0:
        parser.error("run this as root")
    data, port = service_settings(args.service)
    args.data = args.data or data or "/var/lib/myborg"
    args.port = args.port or port or 8420
    if not args.version:
        args.version, args.tarball = latest_release()
        if args.version == version_in(Path(args.root)):
            print(f"My Borg {args.version} is already the latest version.")
            return 0
    if not args.tarball:
        parser.error("--tarball is required with --version")
    return Updater(args).go()


if __name__ == "__main__":
    sys.exit(main())
