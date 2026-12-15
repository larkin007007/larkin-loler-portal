#!/usr/bin/env bash
# ---------------------------------------------------------------------------
#  Verify a deployed LOLER portal.
#
#  Usage:  scripts/verify-deploy.sh https://portal.larkinloler.com
#
#  Checks the things that fail silently. A deployment can look completely
#  healthy — every page 200, login works — while row-level security is off
#  because the connection is a superuser. Nothing in the UI would show it.
#  That is what check 4 is for.
#
#  Exit code 0 = everything passed. Non-zero = at least one check failed.
# ---------------------------------------------------------------------------
set -uo pipefail

BASE="${1:-}"
if [ -z "$BASE" ]; then
  echo "usage: $0 https://portal.larkinloler.com" >&2
  exit 2
fi
BASE="${BASE%/}"

pass=0
fail=0

ok()   { printf '  \033[32mPASS\033[0m  %s\n' "$1"; pass=$((pass+1)); }
bad()  { printf '  \033[31mFAIL\033[0m  %s\n' "$1"; fail=$((fail+1)); }
note() { printf '        %s\n' "$1"; }

# A tiny HTTP helper: prints "status location" for a request.
req() { curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -m 20 "$@"; }

echo
echo "Verifying $BASE"
echo "────────────────────────────────────────────────────────────"

echo
echo "1. TLS and reachability"

body="$(curl -sI -m 20 "$BASE/" 2>/dev/null | head -1 | tr -d '\r')"
case "$body" in
  *" 200"*|*" 307"*|*" 302"*) ok "root responds: $body" ;;
  *) bad "root did not respond correctly: ${body:-no response}" ;;
esac

proto="$(curl -s -o /dev/null -w '%{http_code}' -m 20 "http://$(echo "$BASE" | sed 's|https\?://||')/" 2>/dev/null)"
if [ "$proto" = "301" ] || [ "$proto" = "308" ] || [ "$proto" = "302" ]; then
  ok "http redirects to https ($proto)"
else
  note "http returned $proto — if the host does not auto-redirect, force HTTPS in Vercel"
fi

echo
echo "2. Unauthenticated access is refused"

r="$(req "$BASE/app")"
case "$r" in
  307*|302*|303*) ok "GET /app redirects when signed out ($r)" ;;
  200*) bad "GET /app returned 200 without a session — the tenant area is open" ;;
  *) bad "GET /app returned unexpected: $r" ;;
esac

r="$(req "$BASE/portal")"
case "$r" in
  307*|302*|303*) ok "GET /portal redirects when signed out" ;;
  200*) bad "GET /portal returned 200 without a session" ;;
  *) bad "GET /portal returned unexpected: $r" ;;
esac

echo
echo "3. Public status page"

# An invalid token must render the dead-label page, NOT an error and NOT a
# redirect to login. Ch.8: a dead token is not an outcome, and the page never
# prompts for sign-in.
code="$(curl -s -o /tmp/loler_verify_dead.html -w '%{http_code}' -m 20 \
        "$BASE/a/0000000000000000000000")"
if [ "$code" = "200" ]; then
  ok "unknown token returns 200 (the dead-label page)"
else
  bad "unknown token returned $code — expected 200 with a dead-label page"
fi

# A path-traversal style token must be treated the same way, not errored at.
code="$(curl -s -o /dev/null -w '%{http_code}' -m 20 "$BASE/a/..%2F..%2Fetc%2Fpasswd")"
if [ "$code" = "200" ] || [ "$code" = "404" ]; then
  ok "path-traversal token handled safely ($code)"
else
  bad "path-traversal token returned $code"
fi

# Ch.8: the public page must never show the certificate, the examiner, defects,
# or a sign-in prompt. Check the dead page and, if a real token is supplied,
# that too.
leak=0
for word in "certificate" "examiner" "signature" "sign in" "password" "defect"; do
  if grep -qi "$word" /tmp/loler_verify_dead.html 2>/dev/null; then
    note "dead page mentions '$word' — check whether that is page chrome or a leak"
    leak=1
  fi
done
[ "$leak" = "0" ] && ok "dead page leaks none of: certificate/examiner/signature/sign in/password/defect"

if grep -qi 'noindex' /tmp/loler_verify_dead.html 2>/dev/null; then
  ok "public page sends noindex"
else
  bad "public page has no noindex directive"
fi

if [ -n "${LOLER_TEST_TOKEN:-}" ]; then
  echo
  echo "3b. Live token ${LOLER_TEST_TOKEN:0:8}…"
  code="$(curl -s -o /tmp/loler_verify_live.html -w '%{http_code}' -m 20 \
          "$BASE/a/$LOLER_TEST_TOKEN")"
  [ "$code" = "200" ] && ok "live token returns 200" || bad "live token returned $code"
  if grep -qE 'OUT OF SERVICE|IN TEST|DUE|OVERDUE' /tmp/loler_verify_live.html; then
    ok "live token shows a status"
  else
    bad "live token shows no recognisable status"
  fi
  for word in "examiner" "signature" "sign in" "password" "defect" ".pdf"; do
    if grep -qi "$word" /tmp/loler_verify_live.html 2>/dev/null; then
      bad "live page mentions '$word' — this must not appear publicly"
    fi
  done
fi

echo
echo "4. The check that matters: is row-level security actually on?"

# This is the failure that looks like success. If DATABASE_URL points at a
# superuser (which is what a managed host hands you by default), every RLS
# policy is bypassed and no page will complain. The only way to know is to ask
# the database directly, which this script cannot do without credentials.
#
# So: verify it from the app's own behaviour. A signed-in customer user must
# see fewer assets than exist in total, and a second organisation's data must
# never appear. That needs a login, which a shell script should not hold.
echo "  (cannot be checked from outside — run the three SQL proofs in"
echo "   README-DEPLOY.md §1.4 against the database. Query 1 must return 0.)"
note "automated check: add these to CI once a test login exists"

echo
echo "5. Security headers"

hdrs="$(curl -sI -m 20 "$BASE/login" 2>/dev/null | tr -d '\r')"
echo "$hdrs" | grep -qi 'x-content-type-options' \
  && ok "X-Content-Type-Options present" \
  || note "X-Content-Type-Options not set"
echo "$hdrs" | grep -qi 'strict-transport-security' \
  && ok "HSTS present" \
  || note "HSTS not set — Vercel sets this on custom domains automatically"

echo
echo "6. robots.txt"

rb="$(curl -s -m 20 "$BASE/robots.txt" 2>/dev/null)"
echo "$rb" | grep -q 'Disallow: /a/' \
  && ok "robots.txt disallows /a/" \
  || bad "robots.txt does not disallow /a/"

echo
echo "────────────────────────────────────────────────────────────"
printf '  %d passed, %d failed\n\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
