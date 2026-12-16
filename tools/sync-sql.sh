#!/usr/bin/env bash
# Copy the deployment SQL out of the `loler` repo into public/sql/ so it can be
# downloaded over HTTP.
#
# The SQL lives in a separate repo (that repo is the database; this one is the
# app). Supabase's SQL Editor needs the files pasted in, and the sandbox
# filesystem is not reachable from a browser, so they are mirrored here with
# numbered names in run order.
#
# Run after editing anything in loler/db/.
set -euo pipefail

SQL_SRC="${SQL_SRC:-/home/user/loler}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="$HERE/public/sql"

mkdir -p "$OUT"
rm -f "$OUT"/*.sql "$OUT"/loler-sql.zip

cp "$SQL_SRC/db/roles.sql"  "$OUT/1-roles.sql"
cp "$SQL_SRC/db/schema.sql" "$OUT/2-schema.sql"

# Not a numbered card: a read-only diagnostic you can run at any point to see
# what has actually been applied. Useful because card 2 is neither idempotent
# nor transactional, so an interrupted run can leave a half-built schema.
cp "$SQL_SRC/db/state-check.sql" "$OUT/0-state-check.sql"

# Not numbered cards either: the two post-deployment verification files.
#   verify.sql          run in the SQL Editor (as postgres) — checks the roles,
#                       RLS, views, function ownership and grants.
#   prove-isolation.sql the one that matters, run as loler_connector over psql
#                       — with no tenant context the app role must see zero rows.
cp "$SQL_SRC/db/verify.sql"          "$OUT/verify.sql"
cp "$SQL_SRC/db/verify-all.sql"      "$OUT/verify-all.sql"
cp "$SQL_SRC/db/prove-isolation.sql" "$OUT/prove-isolation.sql"

# The same isolation proof, rewritten to work in the SQL Editor, which always
# connects as postgres. It uses SET LOCAL ROLE inside a transaction so that
# loler_app is the role doing the counting — a superuser would see every row and
# prove nothing. Row 1 reports which role counted, so a run where the switch did
# not stick is visible instead of silently wrong.
cp "$SQL_SRC/db/prove-isolation-editor.sql" "$OUT/prove-isolation-editor.sql"

# Remedy for a defect in an earlier version of card 1: loler_connector was left
# NOLOGIN, which makes connecting impossible. One statement, safe to repeat.
cp "$SQL_SRC/db/fix-connector-login.sql" "$OUT/fix-connector-login.sql"

# The fix for a missing GRANT that no migration ever contained: migration 003
# created the users_auth_lookup POLICY but never granted SELECT on `users` to
# loler_auth, so every sign-in threw "permission denied for table users". The
# dev database had the grant applied by hand, which is why it worked locally.
cp "$SQL_SRC/db/migrations/008-grant-auth-users-lookup.sql" \
   "$OUT/fix-auth-users-grant.sql"

i=3
# Was 00*.sql, which silently stopped at 009 and left 010+ out of the mirror.
for f in "$SQL_SRC"/db/migrations/0*.sql; do
  base="$(basename "$f")"          # e.g. 002-approval-and-visibility.sql
  cp "$f" "$OUT/${i}-${base}"
  i=$((i + 1))
done

# zip, one entry per file, no directory nesting
( cd "$OUT" && python3 - <<'PY'
import glob, zipfile
with zipfile.ZipFile('loler-sql.zip', 'w', zipfile.ZIP_DEFLATED) as z:
    for f in sorted(glob.glob('*.sql')):
        z.write(f, f)
PY
)

echo "synced into $OUT:"
ls -1 "$OUT" | sed 's/^/  /'
