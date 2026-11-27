#!/usr/bin/env bash
# Deploy a given image tag with automatic rollback.
#   REGISTRY=ghcr.io/<owner>/nexvendor bash deploy/deploy.sh <git-sha>
#
# 1. remembers the tag that is running now (deploy/.current-tag -> deploy/.previous-tag)
# 2. pulls the new images and recreates containers one service at a time (rolling: the broker queues absorb the gaps)
# 3. waits for every healthcheck; on failure re-deploys the previous tag.
set -euo pipefail
cd "$(dirname "$0")/.."

NEW_TAG="${1:?usage: deploy.sh <image-tag>}"
export REGISTRY="${REGISTRY:?set REGISTRY}"
STATE=deploy
CURRENT_FILE="$STATE/.current-tag"
PREVIOUS_FILE="$STATE/.previous-tag"
SERVICES="auth-service vendor-service catalogue-service order-service payments-service notifications-service gateway nginx"

OLD_TAG="$(cat "$CURRENT_FILE" 2>/dev/null || echo "")"

roll_to() {
  export IMAGE_TAG="$1"
  docker compose pull --quiet
  docker compose up -d mongo rabbitmq
  for s in $SERVICES; do
    echo "  -> $s"
    docker compose up -d --no-deps "$s"
    # wait for health (compose healthchecks) before touching the next service
    for _ in $(seq 1 30); do
      status="$(docker inspect -f '{{.State.Health.Status}}' "$(docker compose ps -q "$s")" 2>/dev/null || echo starting)"
      [ "$status" = "healthy" ] && break
      sleep 4
    done
    [ "$status" = "healthy" ] || return 1
  done
}

echo "Deploying $NEW_TAG (previous: ${OLD_TAG:-none})"
if roll_to "$NEW_TAG"; then
  [ -n "$OLD_TAG" ] && echo "$OLD_TAG" > "$PREVIOUS_FILE"
  echo "$NEW_TAG" > "$CURRENT_FILE"
  # keep the previous images around as the rollback target; drop older ones
  docker image prune -f >/dev/null
  echo "✅ deployed $NEW_TAG"
else
  echo "❌ health check failed for $NEW_TAG"
  if [ -n "$OLD_TAG" ]; then
    echo "↩ rolling back to $OLD_TAG"
    roll_to "$OLD_TAG" && echo "$OLD_TAG" > "$CURRENT_FILE"
  fi
  exit 1
fi
