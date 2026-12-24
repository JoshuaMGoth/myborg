"""The updater, against a stand-in installation and a local download server."""

import hashlib
import http.server
import io
import json
import os
import sqlite3
import tarfile
import threading
from argparse import Namespace

import pytest

from myborg import updater


def write_app(root, version, extra=""):
    (root / "backend/myborg/static").mkdir(parents=True)
    (root / "backend/pyproject.toml").write_text("")
    (root / "backend/myborg/__init__.py").write_text(f'__version__ = "{version}"\n{extra}')
    (root / "backend/myborg/static/index.html").write_text(version)


@pytest.fixture
def install(tmp_path, monkeypatch):
    root, data, bin_dir = tmp_path / "app", tmp_path / "data", tmp_path / "bin"
    write_app(root, "1.0.0")
    (root / "local-notes.txt").write_text("mine")
    (root / "venv/bin").mkdir(parents=True)
    (root / "venv/installed").write_text('__version__ = "1.0.0"')
    data.mkdir()
    bin_dir.mkdir()
    with sqlite3.connect(data / "myborg.db") as db:
        db.execute("CREATE TABLE t(x)")
    # pip "installs" by copying the version; restarting makes it the running one.
    pip = root / "venv/bin/pip"
    pip.write_text(f"#!/bin/sh\n! grep -q PIPFAIL {root}/backend/myborg/__init__.py || exit 1\n"
                   f"cp {root}/backend/myborg/__init__.py {root}/venv/installed\n")
    systemctl = bin_dir / "systemctl"
    systemctl.write_text(f"#!/bin/sh\ncp {root}/venv/installed {tmp_path}/running\n")
    pip.chmod(0o755)
    systemctl.chmod(0o755)
    monkeypatch.setenv("PATH", f"{bin_dir}:{os.environ['PATH']}")
    monkeypatch.setattr(updater.time, "sleep", lambda _s: None)
    served = {}

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/api/health":
                text = (tmp_path / "running").read_text()
                body = b"broken" if "CRASH" in text else json.dumps({"version": text.split('"')[1]}).encode()
            else:
                body = served["tarball"]
            self.send_response(200)
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()

    def update(version="2.0.0", contains=None, extra="", sha256=None):
        source = tmp_path / f"release-{version}"
        write_app(source, contains or version, extra)
        buffer = io.BytesIO()
        with tarfile.open(fileobj=buffer, mode="w:gz") as tar:
            tar.add(source, arcname=f"myborg-{version}")
        served["tarball"] = buffer.getvalue()
        code = updater.Updater(Namespace(
            root=str(root), data=str(data), service="myborg.service", port=server.server_port, version=version,
            tarball=f"http://127.0.0.1:{server.server_port}/release", sha256=sha256 and sha256(served["tarball"]),
        )).go()
        return code, json.loads((data / "update-status.json").read_text())

    yield Namespace(root=root, data=data, update=update)
    server.shutdown()


def test_update_succeeds_and_saves_the_database(install):
    code, status = install.update(sha256=lambda data: hashlib.sha256(data).hexdigest())
    assert (code, status["state"]) == (0, "success"), status
    assert updater.version_in(install.root) == "2.0.0"
    assert (install.root / "local-notes.txt").read_text() == "mine"
    assert len(list((install.data / "update-backups").glob("*.db"))) == 1
    assert not list(install.root.glob(".update-*"))


@pytest.mark.parametrize("extra", ["# CRASH", "# PIPFAIL"])
def test_a_broken_release_is_rolled_back(install, extra):
    code, status = install.update(extra=extra)
    assert (code, status["state"]) == (1, "rolled_back"), status
    assert updater.version_in(install.root) == "1.0.0"


@pytest.mark.parametrize("options", [
    {"sha256": lambda _data: "0" * 64},
    {"contains": "9.9.9"},
])
def test_a_wrong_download_changes_nothing(install, options):
    code, status = install.update(**options)
    assert (code, status["state"]) == (1, "failed"), status
    assert "Nothing was changed" in status["message"]
    assert updater.version_in(install.root) == "1.0.0"
