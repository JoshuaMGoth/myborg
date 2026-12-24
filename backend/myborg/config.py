"""Application configuration.

Everything is configurable via environment variables with sensible defaults.
All persistent state (database, SSH keys, secret key) lives in DATA_DIR so a
single volume mount captures the entire application state.
"""

from __future__ import annotations

import os
from pathlib import Path

DATA_DIR = Path(os.environ.get("MYBORG_DATA_DIR", "./data")).resolve()
DB_PATH = DATA_DIR / "myborg.db"
SSH_KEY_PATH = DATA_DIR / "ssh" / "id_ed25519"
SECRET_KEY_PATH = DATA_DIR / "secret.key"

HOST = os.environ.get("MYBORG_HOST", "0.0.0.0")
PORT = int(os.environ.get("MYBORG_PORT", "8420"))

# Session lifetime in hours.
SESSION_HOURS = int(os.environ.get("MYBORG_SESSION_HOURS", "72"))

# Where the built frontend lives (served as static files in production).
STATIC_DIR = Path(
    os.environ.get("MYBORG_STATIC_DIR", str(Path(__file__).parent / "static"))
)

# Hard timeout for a single SSH command that is not a long-running borg job.
SSH_COMMAND_TIMEOUT = int(os.environ.get("MYBORG_SSH_TIMEOUT", "30"))

# File-browser indexes: disposable, rebuilt from the repository when missing.
INDEX_DIR = DATA_DIR / "index"
INDEX_MAX_MB = int(os.environ.get("MYBORG_INDEX_MAX_MB", "2048"))
# Prepare each new backup for browsing as soon as it finishes.
INDEX_AFTER_BACKUP = os.environ.get("MYBORG_INDEX_AFTER_BACKUP", "1") not in ("0", "false", "no")


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "ssh").mkdir(parents=True, exist_ok=True)
