#!/usr/bin/env bash
# Bring up the preview: Next on 3100 (internal) + proxy on 5060 (public).
#
# Both are launched with setsid -f so they survive the shell that started them.
# Nothing here uses `&`; a backgrounded job inside a Bash tool call is killed
# when that call returns.
#
# NOTE ON KILLING. `lsof -ti:3100` does not always report a process that was
# started with `setsid -f` in a different session — it silently returns nothing,
# the old next-server keeps the port, and the new build never binds. The
# symptom is a server that answers 200 for routes that exist and 404 for a route
# you just added, because `next start` reads .next once at boot. So this script
# kills by process match as well, and refuses to continue if the old server is
# still standing.
set -uo pipefail
cd "$(dirname "$0")/.."

kill_matching() {
  local pattern="$1"
  local pids
  pids=$(ps -eo pid,args | grep -E "$pattern" | grep -v grep | awk '{print $1}')
  if [ -n "$pids" ]; then
    kill -9 $pids 2>/dev/null || true
  fi
}

# --- free the ports -------------------------------------------------------
for port in 5060 3100; do
  pids=$(lsof -ti:"$port" 2>/dev/null || true)
  [ -n "$pids" ] && kill -9 $pids 2>/dev/null
done
kill_matching 'next-server'
kill_matching 'next start'
kill_matching 'preview_proxy\.py'
sleep 1

# --- refuse to run against a stale server --------------------------------
if curl -s -m 2 -o /dev/null http://127.0.0.1:3100/login; then
  echo "ERROR: something is still serving on 3100; refusing to start a second server" >&2
  exit 1
fi

# --- start Next (internal) ----------------------------------------------
setsid -f npm run start > start.log 2>&1 < /dev/null

code=""
for _ in $(seq 1 60); do
  code=$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:3100/login || true)
  [ "$code" = "200" ] && break
  sleep 0.5
done
if [ "$code" != "200" ]; then
  echo "ERROR: next did not come up on 3100 (last status: ${code:-none})" >&2
  tail -20 start.log >&2
  exit 1
fi
echo "next on 3100: HTTP $code"

# --- start the proxy (public) -------------------------------------------
setsid -f python3 tools/preview_proxy.py --port 5060 --upstream-port 3100 \
  > proxy.log 2>&1 < /dev/null

code2=""
for _ in $(seq 1 20); do
  code2=$(curl -s -m 2 -o /dev/null -w '%{http_code}' http://127.0.0.1:5060/login || true)
  [ "$code2" = "200" ] && break
  sleep 0.5
done
if [ "$code2" != "200" ]; then
  echo "ERROR: proxy did not come up on 5060 (last status: ${code2:-none})" >&2
  tail -20 proxy.log >&2
  exit 1
fi
echo "proxy on 5060: HTTP $code2"
