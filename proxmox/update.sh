#!/usr/bin/env bash
# Update My Borg from the command line. Does the same as the button in Settings:
# downloads the latest release, installs it, and goes back if it doesn't start.
set -euo pipefail
exec python3 "$(dirname "$(readlink -f "$0")")/../backend/myborg/updater.py" "$@"
