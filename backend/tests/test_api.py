"""API smoke tests: setup, auth, and basic CRUD (no SSH involved)."""

import os
import tempfile

import pytest
from fastapi.testclient import TestClient

_tmp = tempfile.mkdtemp(prefix="myborg-test-")
os.environ["MYBORG_DATA_DIR"] = _tmp

from myborg.main import app  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    assert response.json()["ok"] is True


def test_setup_login_flow(client):
    assert client.get("/api/auth/status").json()["needs_setup"] is True

    # Unauthenticated requests are rejected.
    assert client.get("/api/servers").status_code == 401

    response = client.post(
        "/api/auth/setup",
        json={"username": "admin", "password": "supersecret1", "email": "a@b.c"},
    )
    assert response.status_code == 200

    # Second setup attempt is forbidden.
    assert client.post(
        "/api/auth/setup", json={"username": "intruder", "password": "yyyyyyyy"}
    ).status_code == 403

    assert client.get("/api/auth/me").json()["username"] == "admin"

    client.post("/api/auth/logout")
    assert client.get("/api/servers").status_code == 401

    assert client.post(
        "/api/auth/login", json={"username": "admin", "password": "wrong-password"}
    ).status_code == 401
    assert client.post(
        "/api/auth/login", json={"username": "admin", "password": "supersecret1"}
    ).status_code == 200


def test_server_crud(client):
    response = client.post(
        "/api/servers",
        json={"name": "web1", "host": "192.0.2.10", "port": 22, "username": "root"},
    )
    assert response.status_code == 201
    server_id = response.json()["id"]

    servers = client.get("/api/servers").json()
    assert any(s["id"] == server_id for s in servers)

    response = client.put(
        f"/api/servers/{server_id}",
        json={"name": "web1-renamed", "host": "192.0.2.11", "port": 2222, "username": "backup"},
    )
    assert response.json()["name"] == "web1-renamed"
    # Changing endpoint clears the pinned host key.
    assert response.json()["host_key_fingerprint"] is None

    assert client.delete(f"/api/servers/{server_id}").json()["ok"] is True


def test_job_validation_rejects_bad_cron(client):
    response = client.post(
        "/api/jobs",
        json={
            "repository_id": 999, "name": "j", "source_paths": ["/home"],
            "schedule_cron": "not a cron",
        },
    )
    assert response.status_code in (404, 422)


def test_ssh_key_endpoint(client):
    data = client.get("/api/settings/ssh-key").json()
    assert data["public_key"].startswith("ssh-ed25519")
    assert "authorized_keys" in data["authorize_command"]


def test_audit_log_has_entries(client):
    rows = client.get("/api/settings/audit").json()
    actions = [r["action"] for r in rows]
    assert "setup" in actions
    assert "login_failed" in actions
