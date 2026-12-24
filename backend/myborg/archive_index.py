"""On-disk index of one archive's file tree.

Borg can only list an archive by reading all of its metadata, which takes
minutes for millions of files. Archives never change, so My Borg reads each one
once into a small SQLite file and answers every later browse, search and
version lookup from that. No file contents are stored, only names, sizes and
dates. Indexes are disposable: deleting them only costs a re-read.

This module is synchronous and knows nothing about SSH or the web app.
"""

from __future__ import annotations

import base64
import datetime as dt
import json
import os
import sqlite3
from array import array
from collections.abc import Iterable
from pathlib import Path

SCHEMA_VERSION = 1
ROOT_ID = 0
COMMIT_EVERY = 20_000

_SCHEMA = """
CREATE TABLE meta(key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE dirs(id INTEGER PRIMARY KEY, parent INTEGER, name TEXT, mtime INTEGER,
                  size INTEGER DEFAULT 0, files INTEGER DEFAULT 0);
CREATE UNIQUE INDEX dirs_by_name ON dirs(parent, name);
CREATE TABLE files(parent INTEGER, name TEXT, type TEXT, size INTEGER, mtime INTEGER,
                   link TEXT, PRIMARY KEY(parent, name)) WITHOUT ROWID;
"""

SORTS = {"name": "name COLLATE NOCASE", "size": "size", "mtime": "mtime"}


def _raw(text: str) -> bytes:
    # File names are bytes on Linux and may not be valid UTF-8.
    return text.encode("utf-8", "surrogateescape")


def _text(raw: bytes) -> str:
    return raw.decode("utf-8", "surrogateescape")


def _connect(path: Path, readonly: bool) -> sqlite3.Connection:
    if readonly:
        conn = sqlite3.connect(f"file:{path}?mode=ro", uri=True, check_same_thread=False)
    else:
        conn = sqlite3.connect(path, check_same_thread=False)
    conn.text_factory = _text
    return conn


def clean_path(path: str) -> str:
    return "/".join(p for p in (path or "").split("/") if p and p != ".")


def _epoch(value) -> int | None:
    if not value:
        return None
    try:
        parsed = dt.datetime.fromisoformat(value)
    except (TypeError, ValueError):
        return None
    # Borg reports wall-clock time without a zone; keep it exactly as reported.
    return int(parsed.replace(tzinfo=dt.timezone.utc).timestamp())


def _iso(epoch: int | None) -> str | None:
    if epoch is None:
        return None
    try:
        return (dt.datetime(1970, 1, 1) + dt.timedelta(seconds=epoch)).isoformat()
    except OverflowError:
        return None


class IndexBuilder:
    """Consumes `borg list --json-lines` output and writes the index."""

    def __init__(self, path: Path) -> None:
        self.path = path
        for leftover in (path, Path(f"{path}-wal"), Path(f"{path}-shm")):
            leftover.unlink(missing_ok=True)
        self.db = _connect(path, readonly=False)
        # WAL lets the browser read what has been indexed so far.
        self.db.execute("PRAGMA journal_mode=WAL")
        self.db.execute("PRAGMA synchronous=OFF")
        self.db.executescript(_SCHEMA)
        self.db.execute("INSERT INTO dirs(id,parent,name) VALUES(0,-1,'')")
        self.db.commit()
        self.entries = 0
        self._next_id = 1
        self._pending: list[tuple] = []
        # Borg walks depth-first, so parents are nearly always on this stack.
        self._stack: list[tuple[str, int]] = [("", ROOT_ID)]

    def _dir_id(self, path: str) -> int:
        if not path:
            return ROOT_ID
        while self._stack and self._stack[-1][0] != path and not path.startswith(self._stack[-1][0] + "/"):
            if self._stack[-1][0] == "":
                break
            self._stack.pop()
        if self._stack[-1][0] == path:
            return self._stack[-1][1]
        base, parent = self._stack[-1]
        for part in path[len(base):].strip("/").split("/"):
            base = f"{base}/{part}" if base else part
            raw = _raw(part)
            row = self.db.execute(
                "SELECT id FROM dirs WHERE parent=? AND name=CAST(? AS TEXT)", (parent, raw)
            ).fetchone()
            if row:
                parent = row[0]
            else:
                self.db.execute(
                    "INSERT INTO dirs(id,parent,name) VALUES(?,?,CAST(? AS TEXT))",
                    (self._next_id, parent, raw),
                )
                parent = self._next_id
                self._next_id += 1
            self._stack.append((base, parent))
        return parent

    def add(self, item: dict) -> None:
        path = item.get("path") or ""
        encoded = item.get("path_b64")
        if encoded:
            path = _text(base64.b64decode(encoded))
        path = clean_path(path)
        if not path:
            return
        self.entries += 1
        mtime = _epoch(item.get("mtime"))
        kind = item.get("type") or "-"
        if kind == "d":
            self.db.execute("UPDATE dirs SET mtime=? WHERE id=?", (mtime, self._dir_id(path)))
        else:
            parent, _, name = path.rpartition("/")
            link = item.get("source") or item.get("linktarget") or None
            self._pending.append((
                self._dir_id(parent), _raw(name), kind, int(item.get("size") or 0), mtime,
                _raw(link) if link else None,
            ))
        if self.entries % COMMIT_EVERY == 0:
            self.flush()

    def flush(self) -> None:
        self.db.executemany(
            "INSERT OR REPLACE INTO files VALUES(?,CAST(? AS TEXT),?,?,?,CAST(? AS TEXT))",
            self._pending,
        )
        self._pending.clear()
        self.db.commit()

    def add_lines(self, lines: Iterable[bytes]) -> None:
        for line in lines:
            if line.startswith(b"{"):
                self.add(json.loads(line))

    def finish(self, final: Path) -> None:
        """Total up folder sizes, then move the index into place atomically."""
        self.flush()
        size = array("q", bytes(8 * self._next_id))
        files = array("q", bytes(8 * self._next_id))
        for parent, total, count in self.db.execute(
            "SELECT parent, SUM(size), COUNT(*) FROM files GROUP BY parent"
        ):
            size[parent] += total or 0
            files[parent] += count
        # A folder's id is always higher than its parent's, so one pass is enough.
        parents = array("q", bytes(8 * self._next_id))
        for dir_id, parent in self.db.execute("SELECT id, parent FROM dirs"):
            parents[dir_id] = parent
        for dir_id in range(self._next_id - 1, 0, -1):
            size[parents[dir_id]] += size[dir_id]
            files[parents[dir_id]] += files[dir_id]
        self.db.executemany(
            "UPDATE dirs SET size=?, files=? WHERE id=?",
            ((size[i], files[i], i) for i in range(self._next_id)),
        )
        self.db.executemany("INSERT INTO meta VALUES(?,?)", [
            ("schema", str(SCHEMA_VERSION)), ("entries", str(self.entries)),
        ])
        self.db.commit()
        self.db.execute("PRAGMA wal_checkpoint(TRUNCATE)")
        self.db.execute("PRAGMA journal_mode=DELETE")
        self.db.close()
        os.replace(self.path, final)

    def abort(self) -> None:
        self.db.close()
        for leftover in (self.path, Path(f"{self.path}-wal"), Path(f"{self.path}-shm")):
            leftover.unlink(missing_ok=True)


class ArchiveIndex:
    """Read-only queries. Also works on an index that is still being built."""

    def __init__(self, path: Path) -> None:
        self.db = _connect(path, readonly=True)

    def __enter__(self) -> ArchiveIndex:
        return self

    def __exit__(self, *_exc) -> None:
        self.db.close()

    def dir_id(self, path: str) -> int | None:
        current = ROOT_ID
        for part in clean_path(path).split("/"):
            if not part:
                continue
            row = self.db.execute(
                "SELECT id FROM dirs WHERE parent=? AND name=CAST(? AS TEXT)", (current, _raw(part))
            ).fetchone()
            if not row:
                return None
            current = row[0]
        return current

    def _path_of(self, dir_id: int) -> str:
        parts = []
        while dir_id != ROOT_ID:
            row = self.db.execute("SELECT parent, name FROM dirs WHERE id=?", (dir_id,)).fetchone()
            if not row:
                break
            dir_id = row[0]
            parts.append(row[1])
        return "/".join(reversed(parts))

    def get(self, path: str) -> dict | None:
        path = clean_path(path)
        found = self.dir_id(path)
        if found is not None:
            size, files, mtime = self.db.execute(
                "SELECT size, files, mtime FROM dirs WHERE id=?", (found,)
            ).fetchone()
            return {"path": path, "name": path.rpartition("/")[2], "type": "d",
                    "size": size, "files": files, "mtime": _iso(mtime), "link": None}
        parent, _, name = path.rpartition("/")
        parent_id = self.dir_id(parent)
        if parent_id is None:
            return None
        row = self.db.execute(
            "SELECT type, size, mtime, link FROM files WHERE parent=? AND name=CAST(? AS TEXT)",
            (parent_id, _raw(name)),
        ).fetchone()
        if not row:
            return None
        return {"path": path, "name": name, "type": row[0], "size": row[1], "files": 1,
                "mtime": _iso(row[2]), "link": row[3]}

    def children(self, path: str, sort: str = "name", descending: bool = False,
                 query: str = "", offset: int = 0, limit: int = 500) -> dict | None:
        path = clean_path(path)
        parent = self.dir_id(path)
        if parent is None:
            return None
        where, args = "parent=:p", {"p": parent, "limit": limit, "offset": offset}
        if query:
            where += " AND name LIKE :q ESCAPE '\\'"
            args["q"] = _like(query)
        order = f"{SORTS.get(sort, SORTS['name'])} {'DESC' if descending else 'ASC'}"
        rows = self.db.execute(
            f"""SELECT 0 AS grp, name, 'd' AS type, size, mtime, files, NULL AS link FROM dirs WHERE {where}
                UNION ALL SELECT 1, name, type, size, mtime, 1, link FROM files WHERE {where}
                ORDER BY grp, {order}, name LIMIT :limit OFFSET :offset""", args,
        ).fetchall()
        total = self.db.execute(
            f"SELECT (SELECT COUNT(*) FROM dirs WHERE {where}) + (SELECT COUNT(*) FROM files WHERE {where})",
            args,
        ).fetchone()[0]
        prefix = f"{path}/" if path else ""
        return {"path": path, "total": total, "entries": [_entry(prefix + r[1], r[1:]) for r in rows]}

    def search(self, query: str, path: str = "", limit: int = 200) -> dict:
        """Find files and folders by name, optionally below one folder."""
        path = clean_path(path)
        args = {"q": _like(query)}
        cursor = self.db.execute(
            """SELECT parent, name, 'd', size, mtime, files, NULL FROM dirs WHERE id>0 AND name LIKE :q ESCAPE '\\'
               UNION ALL SELECT parent, name, type, size, mtime, 1, link FROM files WHERE name LIKE :q ESCAPE '\\'""",
            args,
        )
        folders: dict[int, str] = {}
        entries: list[dict] = []
        for row in cursor:
            if row[0] not in folders:
                folders[row[0]] = self._path_of(row[0])
            folder = folders[row[0]]
            if path and folder != path and not folder.startswith(path + "/"):
                continue
            if len(entries) == limit:
                return {"entries": entries, "more": True}
            entries.append(_entry(f"{folder}/{row[1]}" if folder else row[1], row[1:]))
        return {"entries": entries, "more": False}

    def entry_count(self) -> int:
        row = self.db.execute("SELECT value FROM meta WHERE key='entries'").fetchone()
        return int(row[0]) if row else 0


def _like(query: str) -> str:
    escaped = query.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    # '*' and '?' work the way people expect from a file manager.
    if "*" in query or "?" in query:
        return escaped.replace("*", "%").replace("?", "_")
    return f"%{escaped}%"


def _entry(path: str, row: tuple) -> dict:
    name, kind, size, mtime, files, link = row
    return {"path": path, "name": name, "type": kind, "size": size, "files": files,
            "mtime": _iso(mtime), "link": link}
