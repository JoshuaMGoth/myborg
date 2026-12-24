#!/usr/bin/env bash
# Deploy the My Borg marketing website to the Hostinger VPS.
#
# Usage:
#   ./deploy/deploy-website.sh [ssh-target]
#
# Defaults to deploy@100.126.34.14 (Tailscale). The script rsyncs website/
# into /home/deploy/myborg.joshuagoth.com — nginx (see
# deploy/nginx.myborg.joshuagoth.com.conf) serves it at
# https://myborg.joshuagoth.com.
set -euo pipefail

TARGET="${1:-deploy@100.126.34.14}"
REMOTE_DIR="/home/deploy/myborg.joshuagoth.com"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

# The demo is built fresh, because rsync --delete would remove a missing one.
(cd "${ROOT}/frontend" && npm run build:demo)

echo "Deploying ${ROOT}/website/ -> ${TARGET}:${REMOTE_DIR}"
ssh "$TARGET" "mkdir -p ${REMOTE_DIR}"
rsync -az --delete "${ROOT}/website/" "${TARGET}:${REMOTE_DIR}/"
echo "Done. Site: https://myborg.joshuagoth.com"
