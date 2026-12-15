#!/usr/bin/env bash
# Bring up the preview: Next on 3100 (internal) + proxy on 5060 (public).
#
# Both are launched with setsid -f so they survive the shell that started them.
# Nothing here uses `&`; a backgrounded job inside a Bash tool call is killed
# when that call returns.
set -uo pipefail
cd "$(dirname "$0")/.."

# --- free the ports -------------------------------------------------------
for port in 5060 3100; do
  pids=$(lsof -ti:"$port" 2>/dev/null || true)
  [ -n "$pids" ] && kill -9 $pids 2>/dev/null
done
sleep 1

# --- start Next (internal) ----------------------------------------------
setsid -f npm run start > start.log 2>&1 < /dev/null

# wait for it to answer
for _ in $(seq 1 40); do
  code=$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login || true)
  [ "$code" = "200" ] && break
  sleep 0.5
done
echo "next on 3100: HTTP ${code:-none}"

# --- start the proxy (public) -------------------------------------------
setsid -f python3 tools/preview_proxy.py --port 5060 --upstream-port 3100 \
  > proxy.log 2>&1 < /dev/null

for _ in $(seq 1 20); do
  code2=$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:5060/login || true)
  [ "$code2" = "200" ] && break
  sleep 0.5
done
echo "proxy on 5060: HTTP ${code2:-none}"
