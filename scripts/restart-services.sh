#!/usr/bin/env bash
cd "$(dirname "$0")/.."
bash scripts/dev-services.sh stop >/dev/null 2>&1
for p in 4000 4001 4002 4003 4004 4005 4006; do pid=$(netstat -ano | grep ":$p " | grep LISTENING | awk '{print $5}' | head -1); [ -n "$pid" ] && taskkill //PID $pid //F >/dev/null 2>&1; done
sleep 2
bash scripts/dev-services.sh start >/dev/null
for i in $(seq 1 14); do
  R=$(curl -s -m 8 localhost:4000/health/all)
  if echo "$R" | node -e "const j=JSON.parse(require('fs').readFileSync(0,'utf8'));process.exit(Object.values(j.services).every(s=>s.status==='OK'&&(s.broker===undefined||s.broker==='connected'))?0:1)" 2>/dev/null; then echo "ALL SERVICES UP"; exit 0; fi
  sleep 8
done
echo "SERVICES NOT HEALTHY"; echo "$R" | head -c 400; exit 1
