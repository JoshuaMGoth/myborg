# My Borg user guide

This guide walks through every part of the dashboard. Remember: nearly every
control also has a hover **ⓘ InfoTip** explaining it in place.

## 1. First run

On first visit My Borg asks you to create the admin account. Pick a strong
password — this account can reach every server you add.

## 2. Adding a server

**Servers → Add server.** You need:

- a display name (anything you like),
- the host/IP and SSH port,
- the SSH user My Borg should connect as.

After saving, My Borg shows a one-line command to authorize its SSH key on the
server. Run it (as the SSH user you chose), then click **Test & detect**.

The test connects, pins the server's host key, detects the OS, and looks for
Borg:

- **Borg found** → the server is marked ready immediately.
- **Borg missing** → the **setup wizard** opens: it shows the exact install
  command for the server's package manager and runs it with one click.

Clicking a server's name opens its **detail page**: connection info, a
click-through **folder browser** for the whole filesystem, and its repositories.

### Choosing the SSH user

`root` is simplest and can back up everything. For a locked-down setup, create
a dedicated user with read access to the paths you back up and write access to
the repository directory and your restore destinations.

## 3. Repositories

A repository is an encrypted, deduplicated vault holding archives.

- **Create new** — pick the server, an absolute path (e.g. `/backups/main`),
  an encryption mode, compression, and a passphrase.
- **Adopt existing** — point My Borg at a Borg repository you already have.
  It verifies access and registers it without changing anything.

Recommendations: `repokey-blake2` encryption, `zstd,3` compression.

> ⚠️ **Write your passphrase down somewhere safe.** Borg encryption has no
> recovery mechanism. That's its strength — and your responsibility.

The repository page shows storage stats (original vs. actual disk after
dedup+compression), the archive list, and the maintenance panel.

## 4. Backup jobs

**Backups → New backup job:**

- **Sources** — absolute paths to back up, one per line. Not sure of the exact
  path? Pick a repository, then click **Browse folders…** to explore the
  server's filesystem and tick folders to add.
- **Excludes** — Borg patterns to skip (`*.tmp`, `*/.cache`, `node_modules`…).
  Exclude generously; caches bloat backups.
- **Schedule** — standard cron syntax with presets. Runs inside My Borg; no
  crontab needed on servers. Leave empty for manual-only jobs.
- **Retention** — how many hourly/daily/weekly/monthly/yearly archives to
  keep. With *prune after backup* enabled, old archives are cleaned up
  automatically after each successful run.

**Run now** starts a job immediately. Watch it live on the dashboard — the
donut shows progress (estimated from the previous run's size, and labeled as
an estimate), data read, new deduplicated data, and the current file.

Exit status mapping: Borg exit 0 = success, 1 = **warning** (finished, but
read the log), >1 = failed.

## 5. Restoring

Open a repository → **Browse & restore** on any archive. The restore window is
a file browser:

1. **Drill down** — click folders to open them, use the breadcrumb or **Jump to
   path** to navigate. (Archives store paths without a leading `/`.)
2. **Select what you need** — tick individual files, whole folders (restored
   recursively), or **Select all shown** for everything at this level. Select
   nothing to restore the whole archive.
3. **Choose the destination directory** on the server — type it or click 📁 to
   browse the server's folders. Files are restored *into* it; My Borg never
   silently overwrites live data in place. Restoring to `/tmp/...` first and
   inspecting is a good habit.

Restores run as live jobs with logs, and are recorded in the audit log.

**Test your restores.** A backup you've never restored from is a hope, not a
backup. Restore one file today.

## 6. Maintenance

On each repository page:

- **Check** — verify repository consistency.
- **Check + verify data** — additionally re-read and verify every chunk
  (thorough; can take a long time on large repos).
- **Compact** — reclaim disk space freed by pruned/deleted archives.
- **Prune…** — apply a retention policy manually. **Always preview**: My Borg
  shows exactly which archives would be kept and deleted before you confirm.
- **Break lock** — clear a stale repository lock after an interrupted run
  (only when you're sure no borg process is still running on the server).

## 7. Notifications

**Settings → Email notifications.** Any SMTP provider works (Gmail app
passwords, Mailgun, self-hosted…). Port 587 uses STARTTLS, 465 implicit TLS.
Choose failures-only (default) or successes too, and use **Send test email**
to verify.

## 8. Settings & audit

- **SSH key** — My Borg's public key and the authorize one-liner, anytime.
- **Change password** — rotate your admin password.
- **Audit log** — who did what, when: logins, restores, deletions, changes.

## 9. If things go wrong

- **"Host key changed" error** — the server was reinstalled (fine: use
  *Edit → re-trust* / the retrust action) or something is intercepting your
  connection (not fine: investigate before re-trusting).
- **Job stuck / repository locked** — cancel the run, then *Break lock* from
  the repository's maintenance panel.
- **Server offline** — check SSH reachability from the My Borg host; the test
  button gives specific errors.
- **Lost admin password** — delete `auth_sessions`/`users` rows from
  `myborg.db` on the host and reload to re-run first-time setup (your servers,
  repos and jobs are preserved), or restore a data-dir backup.
