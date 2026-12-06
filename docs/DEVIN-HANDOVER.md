# Devin Handover: My Borg

You are taking over **My Borg**, a nearly-complete open-source web dashboard for
BorgBackup (https://www.borgbackup.org/). Owner: Joshua M. Goth (@JoshuaMGoth).
Repo target: https://github.com/JoshuaMGoth/myborg · Website: https://myborg.joshuagoth.com

## Project state: WORKING and verified end-to-end

The full lifecycle was tested on a real Proxmox LXC (pve2, CT 108, http://10.10.10.172:8420):
server add → SSH key auth → auto-detect → wizard-installed Borg via apt →
encrypted repo created → backup ran with live progress → auto-prune chained →
file restored from the encrypted archive and content verified.
There are 3 local git commits on `main`; nothing pushed to GitHub yet.

## Architecture (do not change without reason)

- `backend/` — Python 3.11+ FastAPI app (`myborg` package), SQLite via SQLAlchemy 2.
  - `sshconn.py` — agentless SSH (asyncssh), dedicated ed25519 app key in data dir,
    TOFU host-key pinning (fingerprint stored per server, mismatch = hard fail).
  - `borg.py` — PURE functions: command builders + JSON parsers. Unit-tested. Keep pure.
  - `runner.py` — executes borg over SSH, streams `--log-json` stderr progress,
    publishes to `events.py` bus → SSE endpoint `/api/events`. Runs scheduled onto
    the main loop via `run_coroutine_threadsafe` (sync routes run in worker threads —
    do NOT use `asyncio.get_event_loop()` there). Remote commands are wrapped
    `env VARS sh -c '<cmd>'` so BORG_PASSPHRASE survives composite commands.
  - `scheduler.py` — APScheduler cron per BackupJob. `notify.py` — SMTP email.
  - `security.py` — bcrypt passwords, cookie sessions, Fernet encryption of
    passphrases at rest (`data/secret.key`, 0600). Never log/echo passphrases.
  - Routers: auth, servers, repos, jobs, archives, settings, dashboard (+ SSE).
- `frontend/` — Vite + React + TS + Tailwind v4. Builds INTO `backend/myborg/static/`
  (committed to git on purpose — the LXC installer has no Node). Custom CSS classes
  live in `@layer components` in `src/index.css` so Tailwind utilities win.
- `proxmox/myborg-lxc.sh` — standalone LXC installer (Debian 12, systemd unit,
  TimeoutStopSec=10 required because open SSE streams block graceful stop).
  `MYBORG_LOCAL_TGZ=/path.tgz` installs from a tarball instead of git (dev mode).
- `website/` — static landing page for myborg.joshuagoth.com (Hostinger VPS).
- `docker/` — multi-stage Dockerfile + compose. `docs/` — install, user guide, security.

Dev loop: `cd backend && .venv/bin/python -m pytest` (15 tests) ·
`uvicorn myborg.main:app --port 8420` · `cd frontend && npm run build`.
Commit style: imperative subject + bullet body, trailer
`Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` (keep or drop as owner prefers).

## Remaining work (prioritized)

1. **Push to GitHub** (`JoshuaMGoth/myborg`, branch `main`) and verify the Docker
   build works from a clean clone (`docker compose -f docker/docker-compose.yml up`).
   The Dockerfile build has NOT been run yet (no docker on the dev box).
2. **Docker build fix risk**: `npm install` in the Dockerfile has no lockfile commit —
   generate and commit `frontend/package-lock.json`, switch Dockerfile to `npm ci`.
3. **Replace the restore-progress hack**: restore runs stuff their options into
   `JobRun.progress` JSON (see `routers/archives.py` + `runner._run_borg`). Add a
   proper `options` JSON column on JobRun and migrate usage.
4. **Live progress polish**: `RunDetail`/`Dashboard` SSE events occasionally race the
   initial fetch; add reconnect/backoff to `useLiveRuns` (EventSource default retry
   only). `ERR_INCOMPLETE_CHUNKED_ENCODING` noise appears on server restart — benign
   but should reconnect cleanly.
5. **Server detail page**: `/servers` currently shows only the list; a detail page with
   repo browser (`GET /api/servers/{id}/browse` already exists, unused by UI) would
   let users pick source paths visually in the job editor.
6. **Email notifications**: wired and tested at unit level but never sent against a
   real SMTP server — verify with the owner's SMTP creds in Settings → test button.
7. **More screenshots** for README (`docs/screenshots/` — only dashboard.png exists;
   README references it; wizard/job-editor/restore shots welcome).
8. **Roadmap (later)**: REST API tokens for RIOT integration (owner's other app) —
   versioned `/api/v1` + bearer tokens + per-token permissions; remote repo targets
   (ssh://, BorgBase); multi-user roles; webhooks; Borg 2.x.

## Hard constraints

- Never store/commit secrets. Passphrases only via Fernet (`security.encrypt_secret`).
- Destructive ops (prune/delete) must always keep preview-before-execute UX.
- Removing a repo/server from My Borg must NEVER delete data on servers.
- Keep the stack: FastAPI + SQLite + React/Vite/Tailwind. MIT license.
- The committed `backend/myborg/static/` build must stay in sync — rebuild frontend
  in any PR that touches `frontend/`.

## Test infrastructure

- pve2 Proxmox host, root SSH (owner-controlled). LXC 108 = live test instance
  (admin / owner-set password). Safe to destroy and recreate via
  `MYBORG_LOCAL_TGZ` flow — see `proxmox/myborg-lxc.sh` header.
- End-to-end check after changes: health endpoint, add-server → test → backup →
  restore a file, confirm contents.
