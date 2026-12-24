<p align="center">
  <img src="website/logo.png" width="110" alt="My Borg logo" />
</p>

<h1 align="center">My Borg</h1>

<p align="center">
  <strong>The clean, central web dashboard for <a href="https://www.borgbackup.org/">BorgBackup</a>.</strong><br/>
  Manage encrypted, deduplicated backups across every server you own — from one beautiful place.
</p>

<p align="center">
  <a href="https://myborg.joshuagoth.com"><img src="https://img.shields.io/badge/website-myborg.joshuagoth.com-22d3ee?style=flat-square" alt="Website"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-34d399?style=flat-square" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/python-3.11%2B-3776ab?style=flat-square" alt="Python 3.11+">
  <img src="https://img.shields.io/badge/agentless-SSH%20only-fbbf24?style=flat-square" alt="Agentless">
</p>

<p align="center">
  <a href="https://myborg.joshuagoth.com">🌐 Website</a> ·
  <a href="#-quick-start">🚀 Quick start</a> ·
  <a href="#-feature-tour">✨ Features</a> ·
  <a href="#-first-steps-a-5-minute-walkthrough">📖 Walkthrough</a> ·
  <a href="#-security-model">🔒 Security</a> ·
  <a href="#-faq">❓ FAQ</a>
</p>

---

## 💡 What is My Borg?

[BorgBackup](https://www.borgbackup.org/) is one of the best backup tools ever written —
deduplicating, compressing, encrypted, and battle-tested. But it lives on the command
line, and managing it across five, ten, or fifty servers means a pile of shell scripts,
cron entries, and crossed fingers.

**My Borg** gives you one central dashboard for all of it:

- 🖥️ **One pane of glass** for every server, repository, and backup job you have.
- 🤝 **Agentless** — nothing to install on your servers. My Borg connects over plain SSH.
- 🔍 **Auto-detection** — point it at a server and it finds your existing Borg setup.
- 🧙 **Setup wizard** — servers *without* Borg get a guided, click-through install.
- 📊 **Live dashboard** — watch backups run in real time with honest progress charts.
- ♻️ **File browser** — pick a date, open folders, then download or restore exactly what you need.
- 📧 **Email alerts** — know immediately when a backup fails (or succeeds, if you like).
- 💬 **Learn as you go** — every feature has a hover ⓘ InfoTip explaining what it does
  and why it matters. You don't need to be a Borg expert to use it; you might
  accidentally become one.

My Borg is **free and open source** (MIT), built for home labs and small IT teams alike.

> 🌐 **Project website:** [myborg.joshuagoth.com](https://myborg.joshuagoth.com)

---

## 🎬 See it work

**[Try the demo](https://myborg.joshuagoth.com/demo/)** in your browser, with made-up computers and files and nothing to install,
or [watch a deleted file come back](https://myborg.joshuagoth.com/#video) in 35 seconds.

## 📸 Screenshots

![Dashboard with live run stats and success donut](docs/screenshots/dashboard.png)

> Taken from a real instance running in a Proxmox LXC. More screenshots coming as the UI evolves.

---

## ✨ Feature tour

### 🖥️ Live dashboard
The home screen answers one question instantly: **"are my backups okay?"**

- Fleet health at a glance — servers online, repositories, jobs, and 30-day success rate.
- **Live progress donuts** for every running job: data processed, compression, and
  deduplication ratios updating in real time (via server-sent events — no refreshing).
- Honest progress: Borg can't know the total size up front, so My Borg estimates from
  the previous run and *labels the estimate as an estimate*. No fake progress bars.
- Recent activity feed with per-run drill-down to full logs.

### 🤝 Agentless server management
- Add a server with just a hostname, port, and SSH user. My Borg generates its own
  dedicated **ed25519 key** — authorize it with a one-line command shown in the UI.
- **Host-key pinning (TOFU):** the first connection records the server's host key
  fingerprint; every later connection must match. If a server is reinstalled, you
  explicitly re-trust it — man-in-the-middle swaps get stopped cold.
- Auto-detects the OS and **any existing Borg installation**, including its version.
- Remote directory browser for picking backup sources without typing paths blind.

### 🧙 First-time setup wizard
For servers that *don't* have Borg yet:

1. My Borg detects the server's package manager (apt, dnf, yum, pacman, apk, zypper).
2. Shows you exactly what it will run — nothing happens behind your back.
3. Installs Borg with one click and verifies the installed version.
4. Walks you straight into creating your first repository and backup job.

### 🗄️ Repositories, your way
- **Create** new Borg repositories with your choice of encryption mode
  (`repokey-blake2` recommended) and compression (`zstd`, `lz4`, `zlib`, `lzma`).
- **Adopt** existing repositories — My Borg verifies access and reads their stats
  without changing a thing. Your years of existing archives keep working.
- Passphrases are **encrypted at rest** (Fernet/AES) — never stored in plaintext,
  never shown in logs.
- Repository stats: total size, compressed size, deduplicated size — see exactly how
  much disk Borg's deduplication is saving you.

### 📦 Backup jobs that run themselves
- Define **sources** and **exclude patterns** (with examples and InfoTips).
- Schedule with standard **cron expressions** — hourly, nightly, "weekdays at 2am,"
  whatever you need. Scheduling is built in; no crontab editing on the server.
- **Retention policies** (keep hourly/daily/weekly/monthly/yearly) with automatic
  pruning after each successful backup, if you want it.
- Run any job manually with one click. Cancel running jobs. Full log capture.
- Borg's exit codes are respected: warnings are surfaced as warnings, not buried.

### ♻️ Find and restore files
- **Pick a date** from a list grouped by month, or jump to any day.
- **Drill down** through folders of any size. Sort, filter, or search a whole backup.
- **See older versions** of a file and get back the one you need.
- **Download** a file, or a folder as a ZIP, to the computer or phone you're using.
- **Restore** into a new folder on the backed-up computer's Desktop, or anywhere else.
  My Borg creates the folder, so existing files are never overwritten.
- Works while a backup is running. The first time a backup is opened its file list is
  read once; after that it opens instantly, even when the computer is switched off.

### 🔧 Maintenance without fear
- **Prune preview:** see *exactly* which archives would be deleted by a retention
  policy before anything is touched. Destructive actions always show their work first.
- `borg check` (with optional full data verification), `borg compact` to reclaim
  space, and `break-lock` for stuck repositories — all from the UI.
- Removing a repository from My Borg **never deletes data on disk.**

### 📧 Notifications
- SMTP email notifications with TLS/SSL support (587/465), test-send button included.
- Choose your noise level: failures only (default), or successes too.
- Failure emails include the tail of the job log so you can diagnose from your inbox.

### 🔒 Security & audit
- Single-admin authentication with bcrypt-hashed passwords and HTTP-only session cookies.
- Every consequential action — logins, restores, deletions, setting changes — lands in
  a searchable **audit log**.
- Secrets (repo passphrases, SMTP passwords) encrypted at rest with a key stored
  outside the database. See the full [security model](#-security-model) below.

### 💬 Built-in learning
Every non-obvious control in My Borg has a hover **ⓘ InfoTip** written in plain
English: what the setting does, what we recommend, and what to watch out for.
The goal: someone who has never used Borg can be running encrypted, deduplicated,
scheduled backups in ten minutes — and understand what they built.

---

## 🚀 Quick start

### Docker (recommended)

```bash
git clone https://github.com/JoshuaMGoth/myborg.git
cd myborg
docker compose -f docker/docker-compose.yml up -d
```

Open **http://your-host:8420**, create your admin account, and follow the
on-screen first steps. All state lives in a single `data/` volume — back that up
and you can rebuild the container at any time.

### Proxmox (LXC or VM)

My Borg runs happily in a small Debian/Ubuntu LXC container (1 vCPU / 512 MB is
plenty — the heavy lifting happens on your servers, not the dashboard):

```bash
apt update && apt install -y git docker.io docker-compose-v2
git clone https://github.com/JoshuaMGoth/myborg.git /opt/myborg
cd /opt/myborg && docker compose -f docker/docker-compose.yml up -d
```

See [docs/install.md](docs/install.md) for a full Proxmox walkthrough, bare-metal
(no Docker) installs, and **Cloudflare Tunnel** notes for safe remote access.

> ⚠️ My Borg holds SSH access to your servers. If you expose it to the internet,
> put it behind authentication you trust (Cloudflare Access, a VPN, or at minimum
> the tunnel + a strong admin password). See [docs/security.md](docs/security.md).

---

## 📖 First steps: a 5-minute walkthrough

1. **Create your admin account.** First visit shows a one-time setup screen.
2. **Add a server.** *Servers → Add server.* Name it, enter host/port/SSH user.
3. **Authorize the key.** My Borg shows a one-line command — run it on the server
   (or paste the public key into `~/.ssh/authorized_keys` yourself).
4. **Test the connection.** My Borg pins the host key, detects the OS, and looks
   for Borg:
   - ✅ **Borg found** — version detected, server marked ready. Existing repos can
     be adopted as-is.
   - 🧙 **Borg missing** — the setup wizard offers a one-click install using the
     server's package manager.
5. **Create (or adopt) a repository.** Pick a path, encryption mode, and a strong
   passphrase. **Write the passphrase down somewhere safe** — encrypted backups
   are unrecoverable without it. That's the point.
6. **Create a backup job.** Choose sources, excludes, a cron schedule, and a
   retention policy. Click **Run now** to take your first backup immediately.
7. **Watch it live.** The dashboard shows your backup streaming in real time.
8. **Prove it works.** Open *Files*, pick the backup and restore a file to your
   Desktop. A backup you've never restored from is a hope, not a backup.

---

## ⚙️ Configuration

All configuration is via environment variables (set in `docker-compose.yml` or
your service unit):

| Variable | Default | Purpose |
|---|---|---|
| `MYBORG_DATA_DIR` | `./data` | All persistent state: database, SSH key, secret key |
| `MYBORG_PORT` | `8420` | HTTP listen port |
| `MYBORG_HOST` | `0.0.0.0` | HTTP bind address |
| `MYBORG_SESSION_HOURS` | `72` | Login session lifetime |
| `MYBORG_SSH_TIMEOUT` | `30` | Timeout (seconds) for short SSH commands |
| `MYBORG_INDEX_MAX_MB` | `2048` | Most disk space the file browser's lists may use |
| `MYBORG_INDEX_AFTER_BACKUP` | `1` | Read each new backup's file list when it finishes. `0` waits until you open it |

Email (SMTP) is configured in the UI under **Settings → Notifications**.

---

## ⬆️ Updating

Open **Settings → Software updates** and click **Update**. My Borg downloads the
release, saves a copy of its database, installs and restarts. If the new version
doesn't start, the old one is put back.

| Installed with | How to update |
|---|---|
| Proxmox script or `install.sh` | The button, or `bash /opt/myborg/proxmox/update.sh` |
| Docker | `git pull && docker compose -f docker/docker-compose.yml up -d --build` |

**Coming from 0.3.0 or older?** The button in those versions doesn't work on most
systems. Run this once on the My Borg server. Your settings, port and data are kept:

```bash
curl -fsSL https://raw.githubusercontent.com/JoshuaMGoth/myborg/main/install.sh | sudo bash
```

Changes in each version are in the [changelog](CHANGELOG.md).

---

## 🔒 Security model

My Borg is a backup *control plane* — it deliberately holds powerful credentials,
so the design is explicit about trust:

- **SSH:** a dedicated ed25519 keypair generated on first run (`data/ssh/`), never
  your personal keys. Host keys are pinned on first use and verified on every
  connection; mismatches hard-fail with a clear explanation.
- **Secrets at rest:** repository passphrases and SMTP passwords are encrypted
  with a Fernet key (`data/secret.key`, mode 0600) that lives beside — not inside —
  the database. A leaked database dump alone does not expose your passphrases.
- **Passwords:** bcrypt with per-password salts. Sessions are random 256-bit
  tokens in HTTP-only, SameSite cookies.
- **Auditability:** consequential actions are logged with user, action, and detail.
- **Blast-radius honesty:** anyone with full access to the My Borg data directory
  effectively holds your SSH key and secret key. Protect the host like you'd
  protect a password manager. Details in [docs/security.md](docs/security.md).

---

## ❓ FAQ

**Does My Borg replace Borg?**
No — it drives the `borg` binary on your servers over SSH. Your repositories are
100% standard Borg repos. You can always walk away and use the CLI directly.

**Will it touch my existing backups?**
Adopting a repository is read-only registration. My Borg never deletes repository
data unless you explicitly prune or delete archives — and prune always offers a
preview first.

**Where does backup data flow?**
Backups and restores go directly between your server and its repository. The one
exception is the **Download** button in the file browser: those files pass through
My Borg on their way to your browser. They are streamed, never stored on the way.

**Can I use it from Windows or a Mac?**
Yes. My Borg runs in the browser, so you can browse and download from any computer
or phone. Downloaded folders arrive as ZIP files with names Windows accepts. To
back up a computer, it needs an SSH server and Borg: Linux and macOS run Borg
directly, and Windows runs it through WSL.

**What if the My Borg host dies?**
Your backups are unaffected (they're standard Borg repos on your servers). Restore
the dashboard by restoring its `data/` directory, or just re-add your servers and
adopt the repositories again.

**Remote repositories (ssh:// targets, BorgBase, rsync.net)?**
Repository paths accept any Borg-supported URL. First-class UX for remote targets
is on the roadmap below.

**What about Borg 2.x?**
My Borg targets stable Borg 1.2+. Borg 2 support will land once 2.x is declared
stable upstream.

---

## 🗺️ Roadmap

- [ ] Remote repository UX (BorgBase, rsync.net, ssh:// targets)
- [ ] Multi-user support with roles
- [ ] Backup health scoring & missed-schedule alerts
- [ ] Webhooks (Discord, Slack, ntfy, Gotify)
- [ ] Borg 2.x support

✦ *My Borg is part of a growing suite of free, open tools — see
[Centienc](https://joshuagoth.com) and [RIOT](https://joshuagoth.com).*

---

## 🧑‍💻 Development

```bash
# Backend (FastAPI)
cd backend
python3 -m venv .venv && . .venv/bin/activate
pip install -e ".[dev]"
uvicorn myborg.main:app --reload --port 8420

# Frontend (Vite + React), separate shell — proxies /api to :8420
cd frontend
npm install
npm run dev

# Tests
cd backend && python -m pytest
```

Production build: `cd frontend && npm run build` outputs the SPA into
`backend/myborg/static/`, which the backend serves directly — one process, one port.

Contributions, bug reports, and feature requests are welcome →
[github.com/JoshuaMGoth/myborg/issues](https://github.com/JoshuaMGoth/myborg/issues)

---

## 📜 License

[MIT](LICENSE) © [Joshua M. Goth](https://joshuagoth.com)

<p align="center">
  <sub>
    <a href="https://myborg.joshuagoth.com">myborg.joshuagoth.com</a> ·
    Related projects: <a href="https://joshuagoth.com">Centienc</a> · <a href="https://joshuagoth.com">RIOT</a>
  </sub>
</p>
