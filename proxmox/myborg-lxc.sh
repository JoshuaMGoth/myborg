#!/usr/bin/env bash
# ----------------------------------------------------------------------------
# My Borg — Proxmox VE LXC installer
#
# Creates an unprivileged Debian 12 container and installs My Borg as a
# systemd service. Run this ON a Proxmox VE host as root:
#
#   bash -c "$(curl -fsSL https://raw.githubusercontent.com/JoshuaMGoth/myborg/main/proxmox/myborg-lxc.sh)"
#
# Tunables (set as env vars before running):
#   CTID       container ID            (default: next free ID)
#   CT_HOSTNAME container hostname     (default: myborg)
#   CORES      CPU cores               (default: 2)
#   MEMORY     RAM in MB               (default: 1024)
#   DISK       rootfs size in GB       (default: 4)
#   BRIDGE     network bridge          (default: vmbr0)
#   IP         'dhcp' or CIDR,gw pair  (default: dhcp)  e.g. IP="192.168.1.50/24" GATEWAY="192.168.1.1"
#   STORAGE    rootfs storage          (default: auto-detect)
#   MYBORG_REPO git repository to install from
#              (default: https://github.com/JoshuaMGoth/myborg.git)
#   MYBORG_LOCAL_TGZ path to a local source tarball instead of git (dev/testing)
# ----------------------------------------------------------------------------
set -euo pipefail

APP="My Borg"
REPO="${MYBORG_REPO:-https://github.com/JoshuaMGoth/myborg.git}"
CT_HOSTNAME="${CT_HOSTNAME:-myborg}"
CORES="${CORES:-2}"
MEMORY="${MEMORY:-1024}"
DISK="${DISK:-4}"
BRIDGE="${BRIDGE:-vmbr0}"
IP="${IP:-dhcp}"
GATEWAY="${GATEWAY:-}"

c_reset=$'\033[0m'; c_cyan=$'\033[36m'; c_green=$'\033[32m'; c_red=$'\033[31m'; c_dim=$'\033[2m'
msg()  { echo -e "${c_cyan}▶${c_reset} $*"; }
ok()   { echo -e "${c_green}✓${c_reset} $*"; }
die()  { echo -e "${c_red}✗ $*${c_reset}" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run as root on the Proxmox host."
command -v pct >/dev/null || die "pct not found — this must run on a Proxmox VE host."
command -v pveam >/dev/null || die "pveam not found — this must run on a Proxmox VE host."

# --- container ID -----------------------------------------------------------
CTID="${CTID:-$(pvesh get /cluster/nextid)}"
pct status "$CTID" &>/dev/null && die "CTID $CTID already exists. Set CTID=<free id> and retry."

# --- storage ----------------------------------------------------------------
if [[ -z "${STORAGE:-}" ]]; then
  STORAGE=$(pvesm status -content rootdir | awk 'NR>1 {print $1; exit}')
  [[ -n "$STORAGE" ]] || die "No storage with 'rootdir' content found. Set STORAGE=<name>."
fi
TEMPLATE_STORAGE=$(pvesm status -content vztmpl | awk 'NR>1 {print $1; exit}')
[[ -n "$TEMPLATE_STORAGE" ]] || die "No storage with 'vztmpl' content found."

# --- debian 12 template -----------------------------------------------------
msg "Looking for Debian 12 LXC template…"
pveam update >/dev/null 2>&1 || true
TEMPLATE=$(pveam available --section system 2>/dev/null | awk '/debian-12-standard/ {print $2}' | sort -V | tail -1)
[[ -n "$TEMPLATE" ]] || die "No debian-12-standard template available via pveam."
if ! pveam list "$TEMPLATE_STORAGE" | grep -q "$TEMPLATE"; then
  msg "Downloading template $TEMPLATE…"
  pveam download "$TEMPLATE_STORAGE" "$TEMPLATE"
fi
ok "Template ready: $TEMPLATE"

# --- create container -------------------------------------------------------
NET="name=eth0,bridge=${BRIDGE},ip=${IP}"
[[ "$IP" != "dhcp" && -n "$GATEWAY" ]] && NET="${NET},gw=${GATEWAY}"

msg "Creating LXC $CTID (${CORES} cores, ${MEMORY}MB RAM, ${DISK}GB disk on ${STORAGE})…"
pct create "$CTID" "${TEMPLATE_STORAGE}:vztmpl/${TEMPLATE}" \
  --hostname "$CT_HOSTNAME" \
  --cores "$CORES" \
  --memory "$MEMORY" \
  --rootfs "${STORAGE}:${DISK}" \
  --net0 "$NET" \
  --unprivileged 1 \
  --features nesting=1 \
  --onboot 1 \
  --start 1 >/dev/null
ok "Container $CTID created and started."

# --- wait for network -------------------------------------------------------
msg "Waiting for network…"
for i in $(seq 1 30); do
  if pct exec "$CTID" -- ping -c1 -W2 deb.debian.org &>/dev/null; then break; fi
  [[ $i -eq 30 ]] && die "Container has no network after 60s."
  sleep 2
done
ok "Network is up."

run() { pct exec "$CTID" -- bash -c "$*"; }

# --- install ----------------------------------------------------------------
msg "Installing dependencies (this takes a minute)…"
run "export DEBIAN_FRONTEND=noninteractive
     apt-get update -qq
     apt-get install -y -qq git python3 python3-venv python3-pip ca-certificates curl >/dev/null"
ok "Dependencies installed."

if [[ -n "${MYBORG_LOCAL_TGZ:-}" ]]; then
  msg "Installing $APP from local tarball (dev mode)…"
  pct push "$CTID" "$MYBORG_LOCAL_TGZ" /tmp/myborg.tgz
  run "mkdir -p /opt/myborg && tar -xzf /tmp/myborg.tgz -C /opt/myborg --strip-components=1 && rm /tmp/myborg.tgz"
else
  msg "Cloning $APP from $REPO…"
  run "git clone --depth 1 '$REPO' /opt/myborg"
fi

msg "Installing $APP backend…"
run "python3 -m venv /opt/myborg/venv
     /opt/myborg/venv/bin/pip install --quiet --no-cache-dir /opt/myborg/backend"
ok "$APP installed."

# --- systemd service --------------------------------------------------------
msg "Creating systemd service…"
run "mkdir -p /var/lib/myborg
     cat > /etc/systemd/system/myborg.service <<'EOF'
[Unit]
Description=My Borg - web dashboard for BorgBackup
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
Environment=MYBORG_DATA_DIR=/var/lib/myborg
Environment=MYBORG_STATIC_DIR=/opt/myborg/backend/myborg/static
ExecStart=/opt/myborg/venv/bin/python -m uvicorn myborg.main:app --host 0.0.0.0 --port 8420
WorkingDirectory=/opt/myborg/backend
Restart=on-failure
RestartSec=5
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
EOF
     systemctl daemon-reload
     systemctl enable --now myborg.service"

# --- verify -----------------------------------------------------------------
msg "Verifying service health…"
for i in $(seq 1 15); do
  if run "curl -fsS http://localhost:8420/api/health" &>/dev/null; then break; fi
  [[ $i -eq 15 ]] && die "Service did not become healthy. Check: pct exec $CTID -- journalctl -u myborg"
  sleep 2
done

CT_IP=$(pct exec "$CTID" -- hostname -I | awk '{print $1}')
ok "$APP is up!"
echo
echo -e "  ${c_green}┌─────────────────────────────────────────────┐${c_reset}"
echo -e "  ${c_green}│${c_reset}  My Borg installed in LXC ${c_cyan}${CTID}${c_reset}"
echo -e "  ${c_green}│${c_reset}  Open:  ${c_cyan}http://${CT_IP}:8420${c_reset}"
echo -e "  ${c_green}│${c_reset}  ${c_dim}Create your admin account on first visit.${c_reset}"
echo -e "  ${c_green}└─────────────────────────────────────────────┘${c_reset}"
echo -e "  ${c_dim}Update later:  pct exec $CTID -- bash /opt/myborg/proxmox/update.sh${c_reset}"
