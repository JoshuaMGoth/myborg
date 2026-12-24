"""Borg command construction and output parsing.

Pure functions only — everything here is unit-testable without SSH. The runner
module executes these commands remotely and feeds output back into the parsers.

Borg emits machine-readable output with --json / --log-json:
  * `borg create --progress --log-json` writes JSON progress lines to stderr,
    e.g. {"type":"archive_progress","original_size":123,"nfiles":4,...}
  * `borg create --json` writes a final stats document to stdout.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field

from .sshconn import shell_quote

ENCRYPTION_MODES = [
    "repokey-blake2",
    "repokey",
    "keyfile-blake2",
    "keyfile",
    "authenticated-blake2",
    "authenticated",
    "none",
]

COMPRESSION_PRESETS = ["zstd,3", "zstd,10", "lz4", "zlib,6", "lzma,6", "none"]


# --------------------------------------------------------------------------
# Command builders
# --------------------------------------------------------------------------

def version_cmd() -> str:
    return "borg --version"


def os_info_cmd() -> str:
    return ". /etc/os-release 2>/dev/null && echo \"$PRETTY_NAME\" || uname -s"


def install_detect_cmd() -> str:
    """Detect an available package manager for install guidance."""
    return (
        "command -v apt-get >/dev/null && echo apt && exit 0; "
        "command -v dnf >/dev/null && echo dnf && exit 0; "
        "command -v yum >/dev/null && echo yum && exit 0; "
        "command -v pacman >/dev/null && echo pacman && exit 0; "
        "command -v apk >/dev/null && echo apk && exit 0; "
        "command -v zypper >/dev/null && echo zypper && exit 0; "
        "echo unknown"
    )


INSTALL_COMMANDS = {
    "apt": "apt-get update && apt-get install -y borgbackup",
    "dnf": "dnf install -y borgbackup",
    "yum": "yum install -y epel-release && yum install -y borgbackup",
    "pacman": "pacman -Sy --noconfirm borg",
    "apk": "apk add borgbackup",
    "zypper": "zypper install -y borgbackup",
}


def init_cmd(repo_path: str, encryption: str) -> str:
    return f"borg init --encryption={shell_quote(encryption)} {shell_quote(repo_path)}"


def create_cmd(
    repo_path: str,
    archive_name: str,
    source_paths: list[str],
    excludes: list[str] | None = None,
    compression: str = "zstd,3",
    dry_run: bool = False,
) -> str:
    parts = [
        "borg create --json --progress --log-json --stats",
        f"--compression {shell_quote(compression)}",
    ]
    if dry_run:
        parts.append("--dry-run")
    for ex in excludes or []:
        parts.append(f"--exclude {shell_quote(ex)}")
    parts.append(shell_quote(f"{repo_path}::{archive_name}"))
    parts.extend(shell_quote(p) for p in source_paths)
    return " ".join(parts)


# Archives never change, so reading them does not need Borg's lock and works
# while a backup is running. The separate cache folder avoids the client-side
# lock too. runner/gate.py keeps these readers away from prune and compact.
_READ = (
    'export BORG_CACHE_DIR="${XDG_CACHE_HOME:-$HOME/.cache}/myborg-browse"; '
    "borg --bypass-lock"
)


def list_archives_cmd(repo_path: str) -> str:
    return f"{_READ} list --json {shell_quote(repo_path)}"


def repo_info_cmd(repo_path: str) -> str:
    return f"borg info --json {shell_quote(repo_path)}"


def archive_info_cmd(repo_path: str, archive: str) -> str:
    return f"borg info --json {shell_quote(f'{repo_path}::{archive}')}"


INDEX_END = b"#myborg-exit:"


def index_cmd(repo_path: str, archive: str) -> str:
    """List every entry, compressed for the trip. The pipe hides Borg's exit
    code, so it follows as a last line."""
    target = shell_quote(f"{repo_path}::{archive}")
    fmt = shell_quote("{type}{path}{size}{mtime}{source}")
    marker = INDEX_END.decode()
    return f'{{ {_READ} list --json-lines --format {fmt} {target}; echo "{marker}$?"; }} | gzip -1'


def list_contents_cmd(repo_path: str, archive: str, prefix: str = "") -> str:
    target = shell_quote(f"{repo_path}::{archive}")
    return f"{_READ} list --json-lines {target}{_targets([prefix] if prefix else None)}"


def _targets(paths: list[str] | None) -> str:
    # "pp:" makes Borg take the path literally, whatever characters it starts with.
    return "".join(" " + shell_quote(f"pp:{p}") for p in (paths or []))


def common_parent(paths: list[str]) -> str:
    """The deepest folder that contains every given path."""
    parents = [p.strip("/").split("/")[:-1] for p in paths]
    if not parents:
        return ""
    shared = []
    for parts in zip(*parents):
        if len(set(parts)) > 1:
            break
        shared.append(parts[0])
    return "/".join(shared)


def extract_cmd(
    repo_path: str,
    archive: str,
    paths: list[str] | None,
    dest_dir: str,
    dry_run: bool = False,
    new_folder: str | None = None,
    strip: int = 0,
) -> str:
    """Extract into dest_dir, or into a brand-new folder inside it.

    With new_folder, a number is added if the name is taken, so a restore can
    never mix with or overwrite existing files. The folder used is reported as
    a MYBORG_DEST line on stdout.
    """
    base = shell_quote(dest_dir)
    if dest_dir == "~" or dest_dir.startswith("~/"):
        base = '"$HOME"' + shell_quote(dest_dir[1:])
    steps = [f"base={base}", 'mkdir -p "$base" || exit 73']
    if new_folder:
        steps += [
            f"name={shell_quote(new_folder)}", 'dest="$base/$name"', "n=2",
            'while ! mkdir "$dest" 2>/dev/null; do '
            'if [ ! -e "$dest" ] || [ "$n" -gt 999 ]; then echo "Cannot create a folder in $base" >&2; exit 73; fi; '
            'dest="$base/$name ($n)"; n=$((n+1)); done',
            # When connected as root, hand the folder to whoever owns its parent.
            'if [ "$(id -u)" = 0 ]; then chown "$(ls -ldn "$base" | awk \'{print $3":"$4}\')" "$dest"; fi',
        ]
    else:
        steps.append('dest="$base"')
    steps += ['cd "$dest" || exit 73', 'echo "MYBORG_DEST:$(pwd)"']
    flags = "--progress --log-json"
    if dry_run:
        flags += " --dry-run"
    if strip:
        flags += f" --strip-components {int(strip)}"
    target = shell_quote(f"{repo_path}::{archive}")
    steps.append(f"{_READ} extract {flags} {target}{_targets(paths)}")
    return "; ".join(steps)


def cat_cmd(repo_path: str, archive: str, path: str) -> str:
    """Write one file's contents to stdout."""
    return f"{_READ} extract --stdout {shell_quote(f'{repo_path}::{archive}')}{_targets([path])}"


def export_tar_cmd(repo_path: str, archive: str, paths: list[str] | None) -> str:
    """Write the chosen paths to stdout as an uncompressed tar stream."""
    return f"{_READ} export-tar {shell_quote(f'{repo_path}::{archive}')} -{_targets(paths)}"


# Lists folders people are likely to want as a restore destination, on Linux,
# macOS, and Windows through WSL or Cygwin. One "kind|path" per line.
RESTORE_PLACES_SCRIPT = r"""
emit() { if [ -d "$2" ] && [ -w "$2" ]; then echo "$1|$2"; fi; }
echo "os|$(uname -s)"
emit home "$HOME"
for k in DESKTOP DOCUMENTS DOWNLOAD; do
  d=""
  if command -v xdg-user-dir >/dev/null 2>&1; then d=$(xdg-user-dir "$k" 2>/dev/null); fi
  case "$k" in DESKTOP) n=Desktop;; DOCUMENTS) n=Documents;; *) n=Downloads;; esac
  if [ -z "$d" ] || [ "$d" = "$HOME" ] || [ "$d" = "$HOME/" ]; then d="$HOME/$n"; fi
  emit "$n" "$d"
done
for u in /home/* /Users/* /mnt/c/Users/* /cygdrive/c/Users/*; do
  case "$u" in "$HOME"|*/Public|*/Default|*/"Default User"|*/"All Users"|*/Shared|*'*') continue;; esac
  emit Desktop "$u/Desktop"
  emit Desktop "$u/OneDrive/Desktop"
done
emit temp /tmp
"""


def parse_restore_places(stdout: str) -> dict:
    system, places, seen = "", [], set()
    for line in stdout.splitlines():
        kind, _, path = line.partition("|")
        if kind == "os":
            system = path
        elif path and path not in seen:
            seen.add(path)
            places.append({"kind": kind, "path": path})
    # Desktop first: it is the easiest place to find a restored file.
    order = {"Desktop": 0, "Documents": 1, "Downloads": 2, "home": 3, "temp": 4}
    places.sort(key=lambda p: order.get(p["kind"], 5))
    return {"os": system, "places": places}


def prune_cmd(repo_path: str, retention: dict, dry_run: bool = False) -> str:
    parts = ["borg prune --list --log-json"]
    if dry_run:
        parts.append("--dry-run")
    else:
        parts.append("--stats")
    for key in ("keep_last", "keep_hourly", "keep_daily", "keep_weekly", "keep_monthly", "keep_yearly"):
        value = retention.get(key)
        if value:
            parts.append(f"--{key.replace('_', '-')} {int(value)}")
    parts.append(shell_quote(repo_path))
    return " ".join(parts)


def compact_cmd(repo_path: str) -> str:
    return f"borg compact {shell_quote(repo_path)}"


def check_cmd(repo_path: str, verify_data: bool = False) -> str:
    flag = " --verify-data" if verify_data else ""
    return f"borg check --log-json{flag} {shell_quote(repo_path)}"


def delete_archive_cmd(repo_path: str, archive: str) -> str:
    return f"borg delete --log-json {shell_quote(f'{repo_path}::{archive}')}"


def break_lock_cmd(repo_path: str) -> str:
    return f"borg break-lock {shell_quote(repo_path)}"


# --------------------------------------------------------------------------
# Parsers
# --------------------------------------------------------------------------

_VERSION_RE = re.compile(r"borg\s+(\d+\.\d+\.\d+)")


def parse_version(output: str) -> str | None:
    match = _VERSION_RE.search(output)
    return match.group(1) if match else None


@dataclass
class ProgressEvent:
    """Normalized progress extracted from a --log-json stderr line."""

    kind: str  # archive_progress | progress_percent | log | file_status
    original_size: int = 0
    compressed_size: int = 0
    deduplicated_size: int = 0
    nfiles: int = 0
    path: str = ""
    percent: float | None = None
    message: str = ""
    levelname: str = ""
    extra: dict = field(default_factory=dict)


def parse_log_json_line(line: str) -> ProgressEvent | None:
    """Parse one stderr line emitted under --log-json. Returns None for noise."""
    line = line.strip()
    if not line or not line.startswith("{"):
        return None
    try:
        obj = json.loads(line)
    except json.JSONDecodeError:
        return None

    msg_type = obj.get("type", "")
    if msg_type == "archive_progress":
        return ProgressEvent(
            kind="archive_progress",
            original_size=obj.get("original_size", 0) or 0,
            compressed_size=obj.get("compressed_size", 0) or 0,
            deduplicated_size=obj.get("deduplicated_size", 0) or 0,
            nfiles=obj.get("nfiles", 0) or 0,
            path=obj.get("path", "") or "",
            extra=obj,
        )
    if msg_type == "progress_percent":
        return ProgressEvent(
            kind="progress_percent",
            percent=obj.get("current", 0) / obj["total"] * 100 if obj.get("total") else None,
            message=obj.get("msgid", ""),
            extra=obj,
        )
    if msg_type == "log_message":
        return ProgressEvent(
            kind="log",
            message=obj.get("message", ""),
            levelname=obj.get("levelname", "INFO"),
            extra=obj,
        )
    if msg_type == "file_status":
        return ProgressEvent(
            kind="file_status",
            path=obj.get("path", ""),
            message=obj.get("status", ""),
            extra=obj,
        )
    return None


def parse_create_stats(stdout: str) -> dict | None:
    """Parse the final --json document from `borg create`."""
    stdout = stdout.strip()
    if not stdout:
        return None
    try:
        doc = json.loads(stdout)
    except json.JSONDecodeError:
        return None
    archive = doc.get("archive", {})
    stats = archive.get("stats", {})
    return {
        "archive_name": archive.get("name"),
        "duration": archive.get("duration"),
        "original_size": stats.get("original_size"),
        "compressed_size": stats.get("compressed_size"),
        "deduplicated_size": stats.get("deduplicated_size"),
        "nfiles": stats.get("nfiles"),
    }


def parse_archives_list(stdout: str) -> list[dict]:
    try:
        doc = json.loads(stdout)
    except json.JSONDecodeError:
        return []
    return [
        {
            "name": a.get("name"),
            "time": a.get("time"),
            "id": a.get("id"),
        }
        for a in doc.get("archives", [])
    ]


def parse_repo_info(stdout: str) -> dict:
    try:
        doc = json.loads(stdout)
    except json.JSONDecodeError:
        return {}
    cache_stats = (doc.get("cache") or {}).get("stats", {})
    repo = doc.get("repository", {})
    enc = doc.get("encryption", {})
    return {
        "repo_id": repo.get("id"),
        "location": repo.get("location"),
        "last_modified": repo.get("last_modified"),
        "encryption_mode": enc.get("mode"),
        "total_size": cache_stats.get("total_size"),
        "total_csize": cache_stats.get("total_csize"),
        "unique_csize": cache_stats.get("unique_csize"),
        "total_chunks": cache_stats.get("total_chunks"),
    }


def parse_json_lines(stdout: str) -> list[dict]:
    items = []
    for line in stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            items.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return items


def classify_exit(exit_status: int) -> str:
    """Borg exit codes: 0 = success, 1 = warning, >1 = error."""
    if exit_status == 0:
        return "success"
    if exit_status == 1:
        return "warning"
    return "failed"
