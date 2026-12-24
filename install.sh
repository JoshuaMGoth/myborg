#!/usr/bin/env bash
# My Borg installer for Debian 12+ and Ubuntu 22.04+. Installs or upgrades in place.
#   curl -fsSL https://raw.githubusercontent.com/JoshuaMGoth/myborg/main/install.sh | sudo bash
# Options (env): PORT=8420  MYBORG_REPO=<git url>  MYBORG_REF=main  MYBORG_DATA=/var/lib/myborg
set -euo pipefail
REPO=${MYBORG_REPO:-https://github.com/JoshuaMGoth/myborg.git}
REF=${MYBORG_REF:-main}
PREFIX=/opt/myborg
DATA=${MYBORG_DATA:-/var/lib/myborg}
PORT=${PORT:-8420}
UNIT=/etc/systemd/system/myborg.service
if [ -t 1 ]; then GN=$'\033[1;92m' RD=$'\033[01;31m' BL=$'\033[36m' CL=$'\033[m'; else GN="" RD="" BL="" CL=""; fi
ok() { printf ' %s✔%s %s\n' "$GN" "$CL" "$1"; }
die() { printf ' %s✖ %s%s\n' "$RD" "$1" "$CL" >&2; exit 1; }
cat <<BANNER
${RD}  __  ___  ____  ____  ___ ____  ____  ___ ____  ___
 |  \/  |/ _ \|  _ \| __ )/ _ \_   _|/ ___||_ _/ ___||_ _|
 | |\/| | | | | |_) |  _ \ (_) || | | |  _   | | |  _   | |
 | |  | | |_| |  _ <| |_) \__, || | | |_| |  | | |_| |  | |
 |_|  |_|\___/|_| \_\____/|___/ |_|  \____| |___\____| |___|${CL}   BorgBackup dashboard

BANNER
[ "$(id -u)" = 0 ] || die "Run as root: curl -fsSL https://raw.githubusercontent.com/JoshuaMGoth/myborg/main/install.sh | sudo bash"
[ -r /etc/os-release ] || die "Unsupported system: /etc/os-release not found."
# shellcheck disable=SC1091
. /etc/os-release
case "${ID:-}" in
  debian) [ "${VERSION_ID%%.*}" -ge 12 ] 2>/dev/null || die "My Borg needs Debian 12 or newer (found ${PRETTY_NAME:-unknown})." ;;
  ubuntu) [ "${VERSION_ID%%.*}" -ge 22 ] 2>/dev/null || die "My Borg needs Ubuntu 22.04 or newer (found ${PRETTY_NAME:-unknown})." ;;
  *) die "My Borg supports Debian 12+ and Ubuntu 22.04+ (found ${PRETTY_NAME:-unknown}). See https://github.com/JoshuaMGoth/myborg for Docker and Proxmox options." ;;
esac
ok "${PRETTY_NAME}"

PY=$(command -v python3.12 || command -v python3.11 || command -v python3 || true)
[ -n "$PY" ] || die "python3 is required."
"$PY" -c 'import sys; sys.exit(0 if sys.version_info >= (3, 11) else 1)' \
  || die "My Borg needs Python 3.11+ (found $($PY --version 2>&1))."
command -v git >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git >/dev/null; }
command -v curl >/dev/null || { apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq curl >/dev/null; }
ok "Python $($PY --version 2>&1 | awk '{print $2}')"

if [ -f "$UNIT" ] && [ -x "$PREFIX/venv/bin/pip" ]; then
  # Keeps the port, data folder and unit file as they are, and goes back to the
  # old version if the new one doesn't start.
  ok "Upgrading the existing My Borg installation to the latest release"
  TMP=$(mktemp -d)
  trap 'rm -rf "$TMP"' EXIT
  git clone -q --depth 1 --branch "$REF" "$REPO" "$TMP/src"
  "$PY" "$TMP/src/backend/myborg/updater.py" --root "$PREFIX"
  exit
fi

ok "Installing My Borg"
git clone --depth 1 --branch "$REF" "$REPO" "$PREFIX"
"$PY" -m venv "$PREFIX/venv" 2>/dev/null || {
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq python3-venv >/dev/null
  "$PY" -m venv "$PREFIX/venv"
}
"$PREFIX/venv/bin/pip" install -q --upgrade pip
"$PREFIX/venv/bin/pip" install -q "$PREFIX/backend"
ok "Backend installed"

mkdir -p "$DATA"
cat > "$UNIT" <<EOF
[Unit]
Description=My Borg - web dashboard for BorgBackup
After=network-online.target
Wants=network-online.target

[Service]
Environment=MYBORG_DATA_DIR=$DATA
Environment=MYBORG_PORT=$PORT
ExecStart=$PREFIX/venv/bin/python -m uvicorn myborg.main:app --host 0.0.0.0 --port $PORT
Restart=on-failure
TimeoutStopSec=10

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable --now myborg
ok "Service started on port $PORT"

IP=$(hostname -I 2>/dev/null | awk '{print $1}')
cat <<DONE

${GN}My Borg is ready.${CL}
  Local:   http://127.0.0.1:$PORT
  Network: http://${IP:-<this-host>}:$PORT

First visit asks you to create the admin account. Then add your servers
(SSH keys are generated for you) and start backing up.

Useful commands:
  systemctl status myborg     # service status
  journalctl -u myborg -f     # live logs
  $PREFIX/proxmox/update.sh   # update (or use the button in Settings)
DONE
