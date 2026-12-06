# Installing My Borg

My Borg is a single service. All persistent state lives in one data directory,
so backups and migrations are trivial.

## Option 1 — Proxmox VE helper script (recommended for Proxmox users)

On your Proxmox host, as root:

```bash
bash -c "$(curl -fsSL https://raw.githubusercontent.com/JoshuaMGoth/myborg/main/proxmox/myborg-lxc.sh)"
```

This creates an unprivileged Debian 12 LXC (2 cores / 1 GB RAM / 4 GB disk by
default), installs My Borg as a systemd service, and prints the URL when done.

Tunables (prefix the command): `CTID`, `CT_HOSTNAME`, `CORES`, `MEMORY`,
`DISK`, `BRIDGE`, `IP`/`GATEWAY`, `STORAGE`. Example with a static IP:

```bash
IP="192.168.1.60/24" GATEWAY="192.168.1.1" CTID=142 \
  bash -c "$(curl -fsSL https://raw.githubusercontent.com/JoshuaMGoth/myborg/main/proxmox/myborg-lxc.sh)"
```

Updating later:

```bash
pct exec <CTID> -- bash /opt/myborg/proxmox/update.sh
```

## Option 2 — Docker

```bash
git clone https://github.com/JoshuaMGoth/myborg.git
cd myborg
docker compose -f docker/docker-compose.yml up -d
```

Open `http://<host>:8420`. State lives in the `myborg-data` volume.

## Option 3 — Bare metal (systemd)

Requirements: Python 3.11+, git.

```bash
git clone https://github.com/JoshuaMGoth/myborg.git /opt/myborg
python3 -m venv /opt/myborg/venv
/opt/myborg/venv/bin/pip install /opt/myborg/backend
```

Create `/etc/systemd/system/myborg.service`:

```ini
[Unit]
Description=My Borg - web dashboard for BorgBackup
After=network-online.target

[Service]
Environment=MYBORG_DATA_DIR=/var/lib/myborg
Environment=MYBORG_STATIC_DIR=/opt/myborg/backend/myborg/static
ExecStart=/opt/myborg/venv/bin/python -m uvicorn myborg.main:app --host 0.0.0.0 --port 8420
Restart=on-failure
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
```

```bash
systemctl enable --now myborg
```

## Remote access with Cloudflare Tunnel

My Borg holds SSH access to your servers — treat the dashboard like a password
manager. If you want access from outside your LAN:

1. Install `cloudflared` next to My Borg (same LXC/host is fine).
2. Create a tunnel and route a hostname, e.g. `borg.example.com → http://localhost:8420`.
3. **Strongly recommended:** put [Cloudflare Access](https://developers.cloudflare.com/cloudflare-one/)
   (free for small teams) in front of the hostname so authentication happens
   *before* traffic reaches My Borg.
4. Alternatively, keep it LAN-only and use a VPN (WireGuard/Tailscale).

## Backing up My Borg itself

Everything is in the data directory (`/var/lib/myborg`, the Docker volume, or
`MYBORG_DATA_DIR`):

- `myborg.db` — configuration, job history, audit log
- `ssh/` — the app's SSH keypair
- `secret.key` — encrypts stored passphrases

Copy that directory somewhere safe periodically. Restoring it onto a fresh
install fully recovers your setup. Note that your actual **backup data** never
lives here — it's in your Borg repositories on your servers.

## Ports & firewall

| Port | Direction | Purpose |
|---|---|---|
| 8420/tcp | inbound to My Borg | Web UI + API |
| 22/tcp (or custom) | outbound from My Borg | SSH to managed servers |
