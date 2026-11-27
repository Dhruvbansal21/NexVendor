#!/usr/bin/env bash
# Manual rollback to the tag that was live before the current one.
#   REGISTRY=ghcr.io/<owner>/nexvendor bash deploy/rollback.sh
set -euo pipefail
cd "$(dirname "$0")/.."
PREV="$(cat deploy/.previous-tag 2>/dev/null || true)"
[ -n "$PREV" ] || { echo "No previous tag recorded; nothing to roll back to."; exit 1; }
echo "Rolling back to $PREV"
bash deploy/deploy.sh "$PREV"
