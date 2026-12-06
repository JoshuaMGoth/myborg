"""Tests for borg command builders and output parsers."""

import json

from myborg import borg


def test_parse_version():
    assert borg.parse_version("borg 1.2.8\n") == "1.2.8"
    assert borg.parse_version("junk") is None


def test_create_cmd_quotes_and_excludes():
    cmd = borg.create_cmd(
        "/backups/repo", "home-2026", ["/home", "/etc with space"],
        excludes=["*.cache", "it's"], compression="zstd,3",
    )
    assert "borg create --json --progress --log-json --stats" in cmd
    assert "--compression 'zstd,3'" in cmd
    assert "--exclude '*.cache'" in cmd
    assert "--exclude 'it'\\''s'" in cmd
    assert "'/backups/repo::home-2026'" in cmd
    assert "'/etc with space'" in cmd


def test_prune_cmd_retention_and_dry_run():
    cmd = borg.prune_cmd("/r", {"keep_daily": 7, "keep_weekly": 4, "keep_hourly": 0}, dry_run=True)
    assert "--dry-run" in cmd
    assert "--keep-daily 7" in cmd
    assert "--keep-weekly 4" in cmd
    assert "--keep-hourly" not in cmd
    assert "--stats" not in cmd


def test_parse_log_json_archive_progress():
    line = json.dumps({
        "type": "archive_progress", "original_size": 1000,
        "compressed_size": 500, "deduplicated_size": 100,
        "nfiles": 7, "path": "/home/x",
    })
    event = borg.parse_log_json_line(line)
    assert event is not None
    assert event.kind == "archive_progress"
    assert event.original_size == 1000
    assert event.nfiles == 7


def test_parse_log_json_ignores_noise():
    assert borg.parse_log_json_line("not json") is None
    assert borg.parse_log_json_line("") is None
    assert borg.parse_log_json_line('{"type": "unknown_thing"}') is None


def test_parse_create_stats():
    doc = {
        "archive": {
            "name": "a1", "duration": 1.5,
            "stats": {"original_size": 10, "compressed_size": 5,
                      "deduplicated_size": 2, "nfiles": 3},
        }
    }
    stats = borg.parse_create_stats(json.dumps(doc))
    assert stats == {
        "archive_name": "a1", "duration": 1.5, "original_size": 10,
        "compressed_size": 5, "deduplicated_size": 2, "nfiles": 3,
    }
    assert borg.parse_create_stats("") is None


def test_parse_archives_list():
    doc = {"archives": [{"name": "a", "time": "t", "id": "x", "extra": 1}]}
    assert borg.parse_archives_list(json.dumps(doc)) == [{"name": "a", "time": "t", "id": "x"}]
    assert borg.parse_archives_list("garbage") == []


def test_parse_repo_info():
    doc = {
        "repository": {"id": "rid", "location": "/r", "last_modified": "now"},
        "encryption": {"mode": "repokey"},
        "cache": {"stats": {"total_size": 100, "total_csize": 50,
                            "unique_csize": 25, "total_chunks": 9}},
    }
    info = borg.parse_repo_info(json.dumps(doc))
    assert info["repo_id"] == "rid"
    assert info["encryption_mode"] == "repokey"
    assert info["unique_csize"] == 25


def test_classify_exit():
    assert borg.classify_exit(0) == "success"
    assert borg.classify_exit(1) == "warning"
    assert borg.classify_exit(2) == "failed"
