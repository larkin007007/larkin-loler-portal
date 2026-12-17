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

# --- pin the address ------------------------------------------------------
#
# This script answers one question: is the deployment correct? It must not
# report a failure caused by a resolver nobody controls.
#
# When a domain's A record is changed, the old address stays in caches until
# its TTL expires — two hours for the IONOS zone this portal sits in. While
# both addresses are still in circulation a lookup can return the old one,
# the connection goes to a server that no longer serves the domain, and TLS
# fails with "alert internal error". Nothing is wrong with the deployment;
# half the lookups are just stale. It also fails intermittently, which is
# worse than failing always.
#
# So: ask the domain's own nameservers what the address is, pin curl to it
# with --resolve, and print it. If the answer is wrong the real checks still
# fail — this removes the cache, not the check.
#
# Override with VERIFY_PIN=host:port:ip if you want a specific edge.
hst="$(echo "$BASE" | sed -E 's|^https?://||; s|/.*$||; s|:.*$||')"
cport="443"; case "$BASE" in http://*) cport="80";; esac

PIN=""
if [ -n "${VERIFY_PIN:-}" ]; then
  PIN="$VERIFY_PIN"
elif command -v dig >/dev/null 2>&1; then
  found=""
  apex="${hst#www.}"
  # Ask the domain's own nameservers first: they are the source of truth.
  for one in $(dig +short NS "$apex" 2>/dev/null || true); do
    found="$(dig +short "$hst" "@$one" 2>/dev/null | grep -E '^[0-9.]+$' | head -1 || true)"
    [ -n "$found" ] && break
  done
  # Fall back to a public resolver when the nameservers cannot be reached.
  if [ -z "$found" ]; then
    found="$(dig +short A "$hst" @1.1.1.1 2>/dev/null | grep -E '^[0-9.]+$' | head -1 || true)"
  fi
  [ -n "$found" ] && PIN="$hst:$cport:$found"
fi

if [ -n "$PIN" ]; then
  RESOLVE=("--resolve" "$PIN")
  # The http:// redirect check talks to port 80 — pin that too, or it is the
  # one request that can still land on the stale address.
  if [ "$cport" = "443" ]; then
    RESOLVE+=("--resolve" "$hst:80:${PIN##*:}")
  fi
else
  RESOLVE=()
fi

# A tiny HTTP helper: prints "status location" for a request.
req() { curl -s -o /dev/null -w '%{http_code} %{redirect_url}' -m 20 "${RESOLVE[@]}" "$@" 2>/dev/null; }

echo
echo "Verifying $BASE"
if [ -n "$PIN" ]; then
  echo "  (address ${PIN##*:} — from the domain's own nameservers; VERIFY_PIN to override)"
fi
echo "────────────────────────────────────────────────────────────"

echo
echo "1. TLS and reachability"

body="$(curl -sI -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" "$BASE/" 2>/dev/null | head -1 | tr -d '\r')"
case "$body" in
  *" 200"*|*" 307"*|*" 302"*) ok "root responds: $body" ;;
  *) bad "root did not respond correctly: ${body:-no response}" ;;
esac

proto="$(curl -s -o /dev/null -w '%{http_code}' -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" "http://$(echo "$BASE" | sed 's|https\?://||')/" 2>/dev/null)"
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
code="$(curl -s -o /tmp/loler_verify_dead.html -w '%{http_code}' -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" \
        "$BASE/a/0000000000000000000000")"
if [ "$code" = "200" ]; then
  ok "unknown token returns 200 (the dead-label page)"
else
  bad "unknown token returned $code — expected 200 with a dead-label page"
fi

# A path-traversal style token must never resolve to a certificate.
#
# The token must not be *handled* — it must fail. On the sandbox the app sees
# it and returns the dead-label page; on Vercel the edge rejects a literal
# `..` in the path with a plain-text 400 (server: Vercel, no HTML, no stack
# trace) before Next.js is invoked at all. Both are safe outcomes. What would
# not be safe is a 200 that renders a certificate, so the body is checked too.
trav_code="$(curl -s -o /tmp/loler_verify_trav.html -w '%{http_code}' -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" \
              "$BASE/a/..%2F..%2Fetc%2Fpasswd")"
if [ "$trav_code" = "400" ] || [ "$trav_code" = "404" ]; then
  # Platform rejection. Confirm it is the bare platform error, not our page.
  if grep -qi 'root:x:0' /tmp/loler_verify_trav.html 2>/dev/null; then
    bad "path-traversal token: the response body echoed /etc/passwd"
  else
    ok "path-traversal token rejected at the platform edge ($trav_code), nothing leaked"
  fi
elif [ "$trav_code" = "200" ]; then
  if grep -qiE 'root:x:0|passwd' /tmp/loler_verify_trav.html 2>/dev/null; then
    bad "path-traversal token returned 200 and appears to have read a file"
  else
    ok "path-traversal token rendered the dead-label page (200), nothing leaked"
  fi
else
  bad "path-traversal token returned $trav_code — expected 400/404 (platform) or 200 (dead label)"
fi

# The same traversal with percent-encoded dots slips past the edge and reaches
# the app. It must land on the dead-label page, not a certificate.
enc_code="$(curl -s -o /tmp/loler_verify_trav2.html -w '%{http_code}' -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" \
             "$BASE/a/%2E%2E%2Fetc%2Fpasswd")"
if [ "$enc_code" = "200" ] && grep -qi 'no longer active' /tmp/loler_verify_trav2.html 2>/dev/null; then
  ok "percent-encoded traversal renders the dead-label page, not a record"
else
  bad "percent-encoded traversal returned $enc_code — expected 200 with the dead-label page"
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
  code="$(curl -s -o /tmp/loler_verify_live.html -w '%{http_code}' -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" \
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

hdrs="$(curl -sI -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" "$BASE/login" 2>/dev/null | tr -d '\r')"
echo "$hdrs" | grep -qi 'x-content-type-options' \
  && ok "X-Content-Type-Options present" \
  || note "X-Content-Type-Options not set"
echo "$hdrs" | grep -qi 'strict-transport-security' \
  && ok "HSTS present" \
  || note "HSTS not set — Vercel sets this on custom domains automatically"

echo
echo "6. robots.txt"

rb="$(curl -s -m 20 --retry 4 --retry-all-errors "${RESOLVE[@]}" "$BASE/robots.txt" 2>/dev/null)"
echo "$rb" | grep -q 'Disallow: /a/' \
  && ok "robots.txt disallows /a/" \
  || bad "robots.txt does not disallow /a/"

echo
echo "7. Database isolation (needs psql and \$L)"

# These are the checks that caught two real leaks before launch, and they
# cannot be done over HTTP: the application looks perfectly healthy while row
# level security is off. Run them against the SAME database the app uses.
#
#   export L='postgresql://loler_connector.<ref>:<pw>@aws-1-eu-west-2.pooler.supabase.com:6543/postgres?sslmode=require'
#
# If L is not set this section is SKIPPED and says so, because a skipped check
# must never look like a passed one.
if ! command -v psql >/dev/null 2>&1; then
  note "psql not installed — section 7 SKIPPED, not passed"
elif [ -z "${L:-}" ]; then
  note "L not set — section 7 SKIPPED, not passed"
  note "run:  export L='postgresql://loler_connector.<ref>:<pw>@aws-1-eu-west-2.pooler.supabase.com:6543/postgres?sslmode=require'"
else

  q() { psql "$L" -X -A -t -c "$1" 2>&1; }

  # 7a. The connector must not be a superuser and must not bypass RLS.
  ro="$(q "SELECT rolsuper::text || ',' || rolbypassrls::text FROM pg_roles WHERE rolname = current_user;")"
  case "$ro" in
    "false,false") ok "connected role is not superuser and cannot bypass RLS" ;;
    "false,true")  bad "connected role has BYPASSRLS — every policy is decoration" ;;
    "true,"*)      bad "connected role is a SUPERUSER — the Supabase default, and it disables all isolation" ;;
    *)             bad "could not determine role privileges: $ro" ;;
  esac

  # 7b. loler_app with no tenant context must see zero rows, through tables AND
  #     through views. Views run as their owner unless security_invoker is set,
  #     which is how two leaks were found: 4 assets and 2 inspections readable
  #     with no tenant at all.
  for obj in assets inspections customers documents \
             asset_public_visibility inspection_certificate_state; do
    n="$(q "SET ROLE loler_app; SELECT count(*) FROM $obj;" | tail -1)"
    if [ "$n" = "0" ]; then
      ok "loler_app with no tenant context sees 0 rows in $obj"
    elif echo "$n" | grep -qi 'permission denied'; then
      ok "loler_app is denied $obj entirely"
    else
      bad "loler_app with NO tenant context read $n rows from $obj — cross-tenant leak"
    fi
  done

  # 7c. loler_public must hold no table privilege at all.
  n="$(q "SET ROLE loler_public; SELECT count(*) FROM assets;" | tail -1)"
  echo "$n" | grep -qi 'permission denied' \
    && ok "loler_public holds no privilege on assets" \
    || bad "loler_public read assets ($n) — the public role must have table access denied"

  # 7d. The public function must be callable; without it every public page 404s.
  out="$(q "SET ROLE loler_public; SELECT * FROM public_asset_status('ffffffffffffffffffff') LIMIT 1;")"
  case "$out" in
    *"permission denied"*) bad "loler_public cannot execute public_asset_status — the public page will be dead for every token" ;;
    *) ok "public_asset_status is executable by loler_public" ;;
  esac

  # 7e. Every table in public must have RLS enabled AND forced.
  n="$(q "SELECT count(*) FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='public' AND c.relkind='r' AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);" | tail -1)"
  [ "$n" = "0" ] \
    && ok "every table in public has RLS enabled and forced" \
    || bad "$n table(s) in public have RLS off or unforced"

  # 7f. No view may run as its owner.
  n="$(q "SELECT count(*) FROM pg_class c JOIN pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='public' AND c.relkind='v' AND NOT EXISTS (SELECT 1 FROM pg_options_to_table(c.reloptions) WHERE option_name='security_invoker' AND option_value='true');" | tail -1)"
  [ "$n" = "0" ] \
    && ok "every view sets security_invoker (no RLS bypass through a view)" \
    || bad "$n view(s) do not set security_invoker — they run as owner and bypass RLS"
fi

echo
echo "────────────────────────────────────────────────────────────"
printf '  %d passed, %d failed\n\n' "$pass" "$fail"
[ "$fail" -eq 0 ] || exit 1
