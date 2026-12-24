"""Per-repository coordination between readers and operations that remove data.

Browsing, downloads and restores only read immutable archives, so they can run
while a backup is in progress. They must not overlap prune, compact or delete,
which take data away underneath a reader. A waiting writer blocks new readers so
a stream of downloads can never starve maintenance.

All use is on the main event loop.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

DESTRUCTIVE_KINDS = {"prune", "compact"}


class RepoGate:
    def __init__(self) -> None:
        self._cond = asyncio.Condition()
        self._readers = 0
        self._writing = False
        self._writers_waiting = 0

    @property
    def busy_writing(self) -> bool:
        return self._writing or self._writers_waiting > 0

    async def acquire_read(self) -> None:
        async with self._cond:
            await self._cond.wait_for(lambda: not self.busy_writing)
            self._readers += 1

    async def release_read(self) -> None:
        async with self._cond:
            self._readers -= 1
            self._cond.notify_all()

    @asynccontextmanager
    async def read(self):
        await self.acquire_read()
        try:
            yield
        finally:
            await self.release_read()

    @asynccontextmanager
    async def write(self):
        async with self._cond:
            self._writers_waiting += 1
            try:
                await self._cond.wait_for(lambda: not self._writing and self._readers == 0)
                self._writing = True
            finally:
                self._writers_waiting -= 1
                self._cond.notify_all()
        try:
            yield
        finally:
            async with self._cond:
                self._writing = False
                self._cond.notify_all()


_gates: dict[int, RepoGate] = {}


def repo_gate(repo_id: int) -> RepoGate:
    return _gates.setdefault(repo_id, RepoGate())
