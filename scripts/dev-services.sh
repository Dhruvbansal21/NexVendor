#!/usr/bin/env bash
# Start / stop / restart individual backend services in the background (logs in ./logs).
# Used for local dev and for the outage demo.   Usage: scripts/dev-services.sh start|stop|restart [service...]
set -u
cd "$(dirname "$0")/.."
ALL="auth-service vendor-service catalogue-service order-service payments-service notifications-service gateway"
cmd="${1:-start}"; shift || true
targets="${*:-$ALL}"
mkdir -p logs
port_of() {
  case "$1" in
    gateway) echo 4000;; auth-service) echo 4001;; vendor-service) echo 4002;;
    catalogue-service) echo 4003;; order-service) echo 4004;;
    payments-service) echo 4005;; notifications-service) echo 4006;;
  esac
}
stop_one() {
  local pid
  pid=$(netstat -ano 2>/dev/null | grep ":$(port_of "$1") " | grep LISTENING | awk '{print $5}' | head -1)
  if [ -n "$pid" ]; then taskkill //PID "$pid" //F >/dev/null 2>&1 && echo "stopped $1 (pid $pid)"; fi
}
start_one() { (node "services/$1/src/server.js" >"logs/$1.out" 2>&1 &); echo "started $1"; }
for s in $targets; do
  case "$cmd" in
    start) start_one "$s";;
    stop) stop_one "$s";;
    restart) stop_one "$s"; sleep 1; start_one "$s";;
  esac
done
