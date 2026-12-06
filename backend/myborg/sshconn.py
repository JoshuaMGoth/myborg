"""Agentless SSH connectivity.

My Borg generates a dedicated ed25519 keypair on first run. Users authorize it
on their servers (the setup wizard shows the exact command). Host keys are
pinned trust-on-first-use (TOFU): the first successful connection records the
server's host key fingerprint and every later connection must match it.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass

import asyncssh

from . import config


class HostKeyMismatch(Exception):
    """Raised when a server's host key no longer matches the pinned fingerprint."""


class SSHError(Exception):
    pass


def shell_quote(value: str) -> str:
    """POSIX single-quote escaping."""
    return "'" + value.replace("'", "'\\''") + "'"


def ensure_app_key() -> str:
    """Generate the app SSH keypair if missing; return the public key line."""
    config.ensure_dirs()
    priv = config.SSH_KEY_PATH
    pub = priv.with_suffix(".pub")
    if not priv.exists():
        key = asyncssh.generate_private_key("ssh-ed25519", comment="myborg")
        priv.write_bytes(key.export_private_key())
        priv.chmod(0o600)
        pub.write_bytes(key.export_public_key())
    return pub.read_text().strip()


@dataclass
class CommandResult:
    exit_status: int
    stdout: str
    stderr: str


async def connect(
    host: str,
    port: int,
    username: str,
    pinned_fingerprint: str | None,
) -> tuple[asyncssh.SSHClientConnection, str]:
    """Connect to a server; returns (connection, host_key_fingerprint).

    If pinned_fingerprint is set, the server's host key must match it or
    HostKeyMismatch is raised. If None (first connection), the key is accepted
    and its fingerprint returned so the caller can pin it.
    """
    try:
        conn = await asyncio.wait_for(
            asyncssh.connect(
                host,
                port=port,
                username=username,
                client_keys=[str(config.SSH_KEY_PATH)],
                known_hosts=None,
            ),
            timeout=20,
        )
    except (OSError, asyncssh.Error, asyncio.TimeoutError) as exc:
        raise SSHError(f"Could not connect to {username}@{host}:{port}: {exc}") from exc

    key = conn.get_server_host_key()
    fingerprint = key.get_fingerprint("sha256") if key else ""
    if pinned_fingerprint and fingerprint != pinned_fingerprint:
        conn.close()
        raise HostKeyMismatch(
            f"Host key for {host} changed (expected {pinned_fingerprint}, got "
            f"{fingerprint}). If this server was legitimately reinstalled, "
            "re-trust it from the server's settings page."
        )
    return conn, fingerprint


async def run_command(
    conn: asyncssh.SSHClientConnection,
    command: str,
    env: dict[str, str] | None = None,
    timeout: int | None = None,
) -> CommandResult:
    """Run a short remote command. Env vars are injected via an `env` prefix
    with values shell-quoted (SSH servers reject most SetEnv names)."""
    full = command
    if env:
        exports = " ".join(f"{k}={shell_quote(v)}" for k, v in env.items())
        full = f"env {exports} {command}"
    try:
        result = await asyncio.wait_for(
            conn.run(full, check=False),
            timeout=timeout or config.SSH_COMMAND_TIMEOUT,
        )
    except asyncio.TimeoutError as exc:
        raise SSHError(f"Command timed out: {command.split()[0]} ...") from exc
    return CommandResult(
        exit_status=result.exit_status if result.exit_status is not None else -1,
        stdout=result.stdout if isinstance(result.stdout, str) else "",
        stderr=result.stderr if isinstance(result.stderr, str) else "",
    )
