"""Stream files out of an archive to the browser.

Works on any device with a browser. One file is sent as it is; anything else
becomes a ZIP, which Windows, macOS, Linux, iOS and Android all open. Data is
converted on the fly and never stored on the My Borg host.
"""

from __future__ import annotations

import asyncio
import logging
import re
import stat
import tarfile
import tempfile
import time
import zipfile
from collections.abc import Iterator

from .sshconn import wrap_command

log = logging.getLogger("myborg.downloads")

_CHUNK = 256 * 1024
_ALREADY_COMPRESSED = {
    "7z", "aac", "apk", "avi", "avif", "br", "bz2", "docx", "flac", "gif", "gz", "heic", "ipa", "iso", "jar",
    "jpeg", "jpg", "m4a", "m4v", "mkv", "mov", "mp3", "mp4", "mpg", "ogg", "opus", "pdf", "png", "pptx", "rar",
    "tgz", "webm", "webp", "whl", "wmv", "xlsx", "xz", "zip", "zst",
}
_WINDOWS_RESERVED = re.compile(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$", re.I)


class RemoteStream:
    """File-like reader over a remote command, for use from a worker thread."""

    def __init__(self, loop: asyncio.AbstractEventLoop, conn, process) -> None:
        self._loop = loop
        self._conn = conn
        self._process = process
        self._stderr = bytearray()
        self._drain = asyncio.run_coroutine_threadsafe(self._read_stderr(), loop)

    @classmethod
    async def open(cls, conn, command: str, env: dict[str, str]) -> RemoteStream:
        full, stdin = wrap_command(command, env)
        process = await conn.create_process(full, encoding=None)
        process.stdin.write(stdin.encode())
        process.stdin.write_eof()
        return cls(asyncio.get_running_loop(), conn, process)

    async def _read_stderr(self) -> None:
        while chunk := await self._process.stderr.read(65536):
            self._stderr.extend(chunk)
            del self._stderr[:-4000]

    def read(self, size: int = _CHUNK) -> bytes:
        return asyncio.run_coroutine_threadsafe(self._process.stdout.read(size), self._loop).result()

    def finish(self) -> None:
        """Raise unless the remote command succeeded."""
        async def result():
            await self._process.stdout.read()
            return await self._process.wait()

        done = asyncio.run_coroutine_threadsafe(result(), self._loop).result()
        self._drain.result()
        if done.exit_status not in (0, 1):
            raise RuntimeError(self._stderr.decode("utf-8", "replace").strip() or "borg failed")

    def close(self) -> None:
        def stop() -> None:
            self._process.close()

        self._loop.call_soon_threadsafe(stop)


def raw_chunks(stream: RemoteStream) -> Iterator[bytes]:
    try:
        while chunk := stream.read(_CHUNK):
            yield chunk
        stream.finish()
    finally:
        stream.close()


class _Outbox:
    """Write-only file that hands its contents on in chunks."""

    def __init__(self) -> None:
        self._parts: list[bytes] = []

    def write(self, data) -> int:
        self._parts.append(bytes(data))
        return len(data)

    def flush(self) -> None:
        pass

    def take(self) -> bytes:
        data = b"".join(self._parts)
        self._parts.clear()
        return data


def safe_name(path: str, windows: bool) -> str:
    """A ZIP member name the receiving system can create."""
    path = path.encode("utf-8", "replace").decode("utf-8")
    parts = [p for p in path.split("/") if p not in ("", ".", "..")]
    if windows:
        parts = [re.sub(r'[<>:"|?*\\\x00-\x1f]', "_", p) for p in parts]
        parts = [re.sub(r"[. ]+$", "_", p) for p in parts]
        parts = [f"_{p}" if _WINDOWS_RESERVED.match(p) else p for p in parts]
    return "/".join(parts)


def _info(name: str, member: tarfile.TarInfo) -> zipfile.ZipInfo:
    when = time.localtime(max(member.mtime, 0))[:6]
    info = zipfile.ZipInfo(name, date_time=min(max(when, (1980, 1, 1, 0, 0, 0)), (2107, 12, 31, 23, 59, 58)))
    info.create_system = 3
    suffix = name.rpartition(".")[2].lower()
    packed = suffix in _ALREADY_COMPRESSED
    info.compress_type = zipfile.ZIP_STORED if packed else zipfile.ZIP_DEFLATED
    info._compresslevel = 1  # speed matters more than size on a home network
    return info


def zip_chunks(open_tar, prefix: str, windows: bool) -> Iterator[bytes]:
    """Convert a tar stream to a ZIP stream.

    open_tar(paths) starts an export; None means the user's own selection.
    Extra links to a file carry no data in a tar, and their original may be
    outside the selection, so those originals are fetched in a second pass.
    """
    out = _Outbox()
    links: dict[str, list[tuple[str, tarfile.TarInfo]]] = {}
    skipped: list[str] = []
    cut = f"{prefix}/" if prefix else ""

    def shorten(path: str) -> str:
        path = path.strip("/")
        return safe_name(path[len(cut):] if path.startswith(cut) else path, windows)

    def copy(archive: zipfile.ZipFile, name: str, member: tarfile.TarInfo, source, size: int):
        info = _info(name, member)
        info.external_attr = (stat.S_IFREG | (member.mode & 0o777)) << 16
        info.file_size = size
        with archive.open(info, "w", force_zip64=size >= 0x7FFF0000) as target:
            while chunk := source.read(_CHUNK):
                target.write(chunk)
                yield out.take()

    with zipfile.ZipFile(out, "w", allowZip64=True) as archive:
        stream = open_tar(None)
        try:
            with tarfile.open(fileobj=stream, mode="r|", errors="surrogateescape") as tar:
                for member in tar:
                    tar.members.clear()  # otherwise every header stays in memory
                    name = shorten(member.name)
                    if not name:
                        continue
                    if member.isdir():
                        info = _info(name + "/", member)
                        info.external_attr = (stat.S_IFDIR | (member.mode & 0o777)) << 16 | 0x10
                        info.compress_type = zipfile.ZIP_STORED
                        archive.writestr(info, b"")
                    elif member.issym():
                        if windows:
                            skipped.append(f"{name} -> {member.linkname}")
                            continue
                        info = _info(name, member)
                        info.external_attr = (stat.S_IFLNK | 0o777) << 16
                        archive.writestr(info, member.linkname.encode("utf-8", "surrogateescape"))
                    elif member.islnk():
                        links.setdefault(member.linkname.strip("/"), []).append((name, member))
                    elif member.isreg():
                        yield from copy(archive, name, member, tar.extractfile(member), member.size)
                    else:
                        skipped.append(name)
                    if chunk := out.take():
                        yield chunk
            stream.finish()
        finally:
            stream.close()

        originals = list(links)
        for start in range(0, len(originals), 200):
            stream = open_tar(originals[start:start + 200])
            try:
                with tarfile.open(fileobj=stream, mode="r|", errors="surrogateescape") as tar:
                    for member in tar:
                        tar.members.clear()
                        wanted = links.get(member.name.strip("/"), []) if member.isreg() else []
                        if not wanted:
                            continue
                        with tempfile.SpooledTemporaryFile(max_size=16 * 1024 * 1024) as copy_of:
                            source = tar.extractfile(member)
                            while chunk := source.read(_CHUNK):
                                copy_of.write(chunk)
                            for name, link in links.pop(member.name.strip("/")):
                                copy_of.seek(0)
                                yield from copy(archive, name, link, copy_of, member.size)
                stream.finish()
            finally:
                stream.close()
        skipped += [name for names in links.values() for name, _ in names]
        if skipped:
            listing = "\n".join(skipped).encode("utf-8", "replace").decode()
            archive.writestr("_My Borg - not included.txt",
                             f"These links or special files could not be put in a ZIP file:\n\n{listing}\n")
    yield out.take()
