"""Browsing, downloading and restoring, end to end: the real web API, a real
SSH connection and a real encrypted Borg repository."""

import io
import os
import shutil
import subprocess
import time
import zipfile

import pytest
from fastapi.testclient import TestClient

pytestmark = pytest.mark.skipif(not shutil.which("borg"), reason="borg is not installed")

PASSPHRASE = "it's a $ecret; \"quoted\" phrase"
BIG = 2500  # more than the 2,000 entries older versions could show
ODD = "it's ünï $HOME `x` *.txt"


def wait_for(check, seconds=60):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        if (result := check()):
            return result
        time.sleep(0.1)
    raise AssertionError("timed out")


@pytest.fixture(scope="module")
def env(ssh_server, tmp_path_factory):
    source = tmp_path_factory.mktemp("source")
    docs = source / "docs"
    (docs / "many").mkdir(parents=True)
    for i in range(BIG):
        (docs / "many" / f"file-{i:05}.txt").write_text(f"number {i}")
    (docs / "report.txt").write_text("first version")
    (docs / ODD).write_text("odd name")
    (docs / "photo.jpg").write_bytes(os.urandom(300_000))
    os.link(docs / "photo.jpg", docs / "same photo.jpg")
    (docs / "shortcut").symlink_to("report.txt")
    (docs / "aux.txt").write_text("reserved on Windows")
    with open(os.fsencode(docs) + b"/bad-\xff-name", "w") as f:
        f.write("not unicode")

    repo = tmp_path_factory.mktemp("repo") / "repo"
    borg_env = {**ssh_server["env"], "BORG_PASSPHRASE": PASSPHRASE}

    def borg(*args):
        subprocess.run(["borg", *map(str, args)], check=True, env=borg_env, cwd=source, capture_output=True)

    borg("init", "-e", "repokey-blake2", repo)
    borg("create", f"{repo}::day-1", docs)
    (docs / "report.txt").write_text("second version, longer")
    (docs / "new.txt").write_text("only in the second backup")
    borg("create", f"{repo}::day-2", docs)

    from myborg.main import app

    with TestClient(app) as client:
        login = {"username": "admin", "password": "supersecret1"}
        if client.get("/api/auth/status").json()["needs_setup"]:
            client.post("/api/auth/setup", json={**login, "email": "a@b.c"})
        else:
            client.post("/api/auth/login", json=login)
        server = client.post("/api/servers", json={
            "name": "laptop", "host": "127.0.0.1", "port": ssh_server["port"], "username": "me",
        }).json()["id"]
        client.post(f"/api/servers/{server}/test")
        made = client.post("/api/repos", json={
            "server_id": server, "name": "Laptop", "path": str(repo), "encryption": "repokey-blake2",
            "passphrase": PASSPHRASE, "mode": "adopt",
        })
        assert made.status_code == 201, made.text
        yield {
            "client": client, "url": f"/api/archives/{made.json()['id']}", "repo_id": made.json()["id"],
            "docs": str(docs).strip("/"), "home": ssh_server["home"], "commands": ssh_server["commands"],
            "server": server, "source": source, "repo": repo, "borg": borg,
        }


@pytest.fixture(scope="module")
def ready(env):
    """Both backups indexed."""
    client, url = env["client"], env["url"]
    assert [a["name"] for a in client.get(url).json()["archives"]] == ["day-1", "day-2"]
    for name in ("day-1", "day-2"):
        assert client.post(f"{url}/{name}/index").status_code == 200

        def done():
            state = client.get(f"{url}/{name}/index").json()
            assert state["state"] != "failed", state
            return state["state"] == "ready"

        wait_for(done)
    return env


def files(env, archive="day-2", **params):
    response = env["client"].get(f"{env['url']}/{archive}/files", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def fetch(env, paths, archive="day-2", agent="Mozilla/5.0 (X11; Linux x86_64)"):
    link = env["client"].post(f"{env['url']}/{archive}/download", json={"paths": paths})
    assert link.status_code == 200, link.text
    return env["client"].get(link.json()["url"], headers={"User-Agent": agent}), link.json()


def restore(env, archive="day-2", **body):
    started = env["client"].post(f"{env['url']}/{archive}/restore", json=body)
    assert started.status_code == 200, started.text

    def finished():
        run = env["client"].get(f"/api/jobs/runs/{started.json()['run_id']}").json()
        return run if run["status"] not in ("queued", "running") else None

    return wait_for(finished)


def test_large_folder_is_complete_and_paged(ready):
    many = f"{ready['docs']}/many"
    seen = []
    while len(seen) < BIG:
        page = files(ready, path=many, offset=len(seen), limit=1000)
        assert page["total"] == BIG
        assert page["entries"]
        seen += [e["name"] for e in page["entries"]]
    assert seen == [f"file-{i:05}.txt" for i in range(BIG)]


def test_folder_details_sort_and_filter(ready):
    listing = files(ready, path=ready["docs"])
    assert listing["entries"][0]["name"] == "many"  # folders first
    assert listing["entries"][0]["files"] == BIG
    names = {e["name"] for e in listing["entries"]}
    assert ODD in names and "new.txt" in names and len(names) == 9
    by_size = files(ready, path=ready["docs"], sort="size", desc=True)["entries"]
    assert by_size[1]["size"] == 300_000
    assert [e["name"] for e in files(ready, path=ready["docs"], q="report")["entries"]] == ["report.txt"]
    missing = ready["client"].get(f"{ready['url']}/day-2/files", params={"path": "no/such"})
    assert missing.status_code == 404


def test_search_and_versions(ready):
    found = ready["client"].get(f"{ready['url']}/day-2/search", params={"q": "file-0249?.txt"}).json()
    assert len(found["entries"]) == 10
    history = ready["client"].get(f"{ready['url']}/versions", params={"path": f"{ready['docs']}/report.txt"}).json()
    assert [v["entry"]["size"] for v in history["versions"]] == [13, 22]
    assert all(v["changed"] for v in history["versions"])


def test_download_single_file_from_an_older_backup(ready):
    response, link = fetch(ready, [f"{ready['docs']}/report.txt"], archive="day-1")
    assert response.content == b"first version"
    assert 'filename="report.txt"' in response.headers["content-disposition"]
    # The link works once.
    assert ready["client"].get(link["url"]).status_code == 404


def test_download_odd_name_and_hard_link(ready):
    assert fetch(ready, [f"{ready['docs']}/{ODD}"])[0].content == b"odd name"
    assert len(fetch(ready, [f"{ready['docs']}/same photo.jpg"])[0].content) == 300_000


def test_download_folder_as_zip(ready):
    response, link = fetch(ready, [ready["docs"]])
    assert link["filename"].startswith("docs ") and link["filename"].endswith(".zip")
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        assert archive.testzip() is None
        names = set(archive.namelist())
        assert "docs/report.txt" in names and "docs/many/file-02499.txt" in names
        # Both names of a hard link have the full contents.
        assert archive.read("docs/photo.jpg") == archive.read("docs/same photo.jpg")


def test_zip_for_windows_has_only_names_windows_accepts(ready):
    response, _ = fetch(ready, [f"{ready['docs']}/{ODD}", f"{ready['docs']}/aux.txt", f"{ready['docs']}/shortcut"],
                        agent="Mozilla/5.0 (Windows NT 10.0; Win64; x64)")
    with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
        names = set(archive.namelist())
        assert names == {ODD.replace("*", "_"), "_aux.txt", "_My Borg - not included.txt"}
        assert "shortcut" in archive.read("_My Borg - not included.txt").decode()


def test_restore_makes_a_new_folder_on_the_desktop(ready):
    places = ready["client"].get(f"{ready['url']}/restore-places").json()["places"]
    desktop = next(p["path"] for p in places if p["kind"] == "Desktop")
    assert desktop == str(ready["home"] / "Desktop")
    body = {"paths": [f"{ready['docs']}/report.txt", f"{ready['docs']}/{ODD}"],
            "dest_dir": desktop, "new_folder": "Restored files", "keep_structure": False}
    first, second = restore(ready, **body), restore(ready, archive="day-1", **body)
    assert first["status"] == second["status"] == "success", first["log"] + second["log"]
    one, two = first["options"]["final_dest"], second["options"]["final_dest"]
    assert one == f"{desktop}/Restored files"
    assert two != one  # never into a folder that already exists
    assert open(f"{one}/report.txt").read() == "second version, longer"
    assert open(f"{two}/report.txt").read() == "first version"
    assert open(f"{one}/{ODD}").read() == "odd name"


def test_restore_keeps_structure_when_asked(ready):
    run = restore(ready, paths=[f"{ready['docs']}/report.txt"], dest_dir="~/Desktop", new_folder="With folders")
    assert run["status"] == "success", run["log"]
    assert os.path.isfile(f"{run['options']['final_dest']}/{ready['docs']}/report.txt")


def test_restore_rejects_unsafe_requests(ready):
    url = f"{ready['url']}/day-2/restore"
    for body in ({"dest_dir": "relative"}, {"dest_dir": "/tmp", "new_folder": "../x"},
                 {"dest_dir": "/tmp", "keep_structure": False}):
        assert ready["client"].post(url, json=body).status_code == 422


def test_restore_and_browse_work_during_a_backup(ready):
    """A running backup holds Borg's lock, which must not get in the way."""
    lock = subprocess.Popen(
        ["borg", "with-lock", str(ready["repo"]), "sleep", "20"],
        env={**os.environ, "HOME": str(ready["home"]), "BORG_PASSPHRASE": PASSPHRASE},
    )
    try:
        wait_for(lambda: (ready["repo"] / "lock.exclusive").exists())
        assert len(ready["client"].get(ready["url"]).json()["archives"]) == 2
        run = restore(ready, paths=[f"{ready['docs']}/new.txt"], dest_dir="~/Desktop", new_folder="During")
        assert run["status"] == "success", run["log"]
        assert lock.poll() is None
    finally:
        lock.terminate()
        lock.wait()


def test_old_contents_endpoint_still_answers(ready):
    old = ready["client"].get(f"{ready['url']}/day-2/contents", params={"prefix": f"{ready['docs']}/many"}).json()
    assert len(old["entries"]) == BIG and old["truncated"] is False
    assert set(old["entries"][0]) == {"path", "type", "size", "mtime"}


def test_passphrase_never_appears_in_a_command(ready):
    assert any("borg" in c for c in ready["commands"])
    assert not any("ecret" in c for c in ready["commands"])


def test_backup_is_ready_to_browse_when_it_finishes(ready):
    client = ready["client"]
    job = client.post("/api/jobs", json={
        "repository_id": ready["repo_id"], "name": "auto", "source_paths": [str(ready["source"])], "schedule_cron": None,
    })
    assert job.status_code == 201, job.text
    assert client.post(f"/api/jobs/{job.json()['id']}/run").status_code == 200

    def indexed():
        archives = client.get(f"{ready['url']}?cached=true").json()["archives"]
        return len(archives) == 3 and archives[-1]["index"] == "ready"

    wait_for(indexed)


def test_offline_computer_can_still_be_browsed(ready):
    client = ready["client"]
    server = client.get(f"/api/servers").json()[0]
    assert server["id"] == ready["server"]
    from myborg.db import session_factory
    from myborg.models import Server

    db = session_factory()()
    row = db.get(Server, ready["server"])
    port, row.port = row.port, 1
    db.commit()
    try:
        listing = client.get(ready["url"]).json()
        assert listing["offline"] and len(listing["archives"]) == 3
        assert files(ready, path=ready["docs"])["total"] == 9
    finally:
        row.port = port
        db.commit()
        db.close()
