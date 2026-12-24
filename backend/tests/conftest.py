"""Shared fixtures: a real SSH server that runs commands on this machine."""

import asyncio
import os
import subprocess
import tempfile
import threading

import asyncssh
import pytest

os.environ.setdefault("MYBORG_DATA_DIR", tempfile.mkdtemp(prefix="myborg-test-"))


class _NoAuth(asyncssh.SSHServer):
    def begin_auth(self, username):
        return False


@pytest.fixture(scope="session")
def ssh_server(tmp_path_factory):
    """A computer to back up. Yields its port, home folder and every command it was sent."""
    home = tmp_path_factory.mktemp("home")
    (home / "Desktop").mkdir()
    commands: list[str] = []
    env = {"PATH": os.environ["PATH"], "HOME": str(home), "LANG": "C.UTF-8"}

    async def run(process):
        commands.append(process.command)
        child = subprocess.Popen(
            process.command, shell=True, env=env, start_new_session=True,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        )
        await process.redirect(stdin=child.stdin, stdout=child.stdout, stderr=child.stderr)
        code = await asyncio.to_thread(child.wait)
        await process.stdout.drain()
        process.exit(code)

    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever, daemon=True)
    thread.start()

    async def listen():
        return await asyncssh.listen(
            "127.0.0.1", 0, server_factory=_NoAuth, process_factory=run, encoding=None,
            server_host_keys=[asyncssh.generate_private_key("ssh-ed25519")],
        )

    server = asyncio.run_coroutine_threadsafe(listen(), loop).result()
    yield {"port": server.get_port(), "home": home, "commands": commands, "env": env}
    loop.call_soon_threadsafe(server.close)
    loop.call_soon_threadsafe(loop.stop)
    thread.join(5)
