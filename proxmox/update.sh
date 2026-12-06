#!/usr/bin/env bash
# Update an existing My Borg install (run inside the container as root).
set -euo pipefail

cd /opt/myborg
echo "▶ Pulling latest My Borg…"
git pull --ff-only
echo "▶ Updating backend…"
/opt/myborg/venv/bin/pip install --quiet --no-cache-dir --upgrade /opt/myborg/backend
echo "▶ Restarting service…"
systemctl restart myborg.service
sleep 2
curl -fsS http://localhost:8420/api/health >/dev/null && echo "✓ My Borg updated and healthy."
