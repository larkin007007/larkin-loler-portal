-- ===========================================================================
--  PROVE — the isolation test, written so it CAN run in the Supabase SQL
--  Editor. Companion to prove-isolation.sql (which needs psql).
--
--  WHAT IS BEING PROVEN
--  Spec Ch.13: "one forgotten clause in one new endpoint is a cross-tenant
--  data leak, and you will not notice it." Deny-by-default means that with no
--  tenant context the application role must see ZERO rows. Anything else is a
--  leak — not a warning, a leak.
--
--  WHY THE ROLE SWITCH IS ESSENTIAL HERE
--  The SQL Editor always connects as postgres, which is a superuser, and a
--  superuser ignores every row-level security policy. A plain
--  `SELECT count(*) FROM assets` run there returns every row for every tenant
--  and tells you nothing — it would say the database is wide open when in fact
--  it is not.
--
--  So this file does what the application does:
--      SET LOCAL ROLE loler_connector;   -- the only login, inherits nothing
--      SET LOCAL ROLE loler_app;         -- the role that touches tables
--  Once current_user is loler_app, RLS is genuinely enforced: loler_app is
--  neither superuser nor BYPASSRLS. Row 1 of the output states which role did
--  the counting, so a run where the switch did not stick is visible rather than
--  silently wrong.
--
--  SET LOCAL + the BEGIN/COMMIT below is deliberate: the role change lasts for
--  this transaction only and reverts at COMMIT. A plain SET ROLE would linger
--  on the editor's pooled connection, and your next query would mysteriously
--  return no rows.
--
--  HOW TO RUN IT
--  Press Run on the WHOLE file — do not highlight one line. If the SET LOCAL
--  lines are skipped, row 1 says current_user = postgres and the RESULT row
--  says the run proves nothing.
--
--  HOW TO READ IT
--  One table, 11 rows: the role in effect (1 row), five tenant tables, two
--  views, three configuration checks, then a RESULT row. Every count must be 0.
-- ===========================================================================

-- Defensive, and it matters here more than anywhere: if a previous run left a
-- transaction open with the role switched, `BEGIN` below would warn and the
-- SET LOCAL lines would apply to a transaction this file did not start. RESET
-- ROLE puts the connection back to postgres and costs nothing when it is
-- already there.
RESET ROLE;

BEGIN;

SET LOCAL ROLE loler_connector;
SET LOCAL ROLE loler_app;

WITH
  -- 1. Which role is actually doing the counting? Without this the counts
  --    below might be read as postgres, which would prove nothing at all.
  --    session_user stays postgres and is irrelevant: row-level security is
  --    decided by current_user.
  role_now AS (
    SELECT current_user::text AS cu, session_user::text AS su
  ),

  -- 2. Every tenant table, counted by the role the application uses, with no
  --    tenant context set. All must be 0.
  counts AS (
    SELECT 'assets'                        AS obj, count(*) AS n FROM assets
    UNION ALL SELECT 'inspections',        count(*) FROM inspections
    UNION ALL SELECT 'customers',          count(*) FROM customers
    UNION ALL SELECT 'documents',          count(*) FROM documents
    UNION ALL SELECT 'users',              count(*) FROM users
  ),

  -- 3. The two VIEWS. This was a real leak in this schema: a view runs as its
  --    OWNER unless security_invoker is set, and both views are owned by
  --    postgres. Before migration 006, loler_app with no tenant context could
  --    read 4 assets and 2 inspections through them, including every
  --    public_token — the value that resolves the public status page.
  vcounts AS (
    SELECT 'asset_public_visibility'       AS obj, count(*) AS n FROM asset_public_visibility
    UNION ALL SELECT 'inspection_certificate_state', count(*) FROM inspection_certificate_state
  ),

  -- 4. The configuration the counts above depend on.
  cfg AS (
    SELECT
      (SELECT count(*) FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND c.relkind = 'r'
          AND NOT (c.relrowsecurity AND c.relforcerowsecurity))            AS tables_unforced,
      (SELECT count(*) FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND c.relkind = 'v'
          AND NOT ('security_invoker=true' = ANY (coalesce(c.reloptions, ARRAY[]::text[])))) AS views_unsafe,
      (SELECT count(*) FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND c.relkind = 'r'
          AND has_table_privilege('loler_public', c.oid, 'SELECT'))        AS public_readable
  )

SELECT '1. role in effect' AS check_name,
       CASE WHEN r.cu = 'loler_app' THEN 'PASS' ELSE 'FAIL' END AS verdict,
       'current_user = ' || r.cu
         || CASE WHEN r.cu <> 'loler_app'
                 THEN '  <-- the SET LOCAL ROLE lines did not run. Run the WHOLE file; this run proves nothing.'
                 ELSE ' (RLS applies to this role; session_user = ' || r.su || ' is irrelevant)' END AS detail
  FROM role_now r

UNION ALL
SELECT '2. ' || c.obj || ' visible with no tenant context',
       CASE WHEN c.n = 0 THEN 'PASS' ELSE 'FAIL' END,
       c.n || ' row(s), must be 0' || CASE WHEN c.n > 0 THEN '  <-- CROSS-TENANT LEAK. STOP.' ELSE '' END
  FROM counts c

UNION ALL
SELECT '3. view ' || v.obj || ' visible with no tenant context',
       CASE WHEN v.n = 0 THEN 'PASS' ELSE 'FAIL' END,
       v.n || ' row(s), must be 0' || CASE WHEN v.n > 0 THEN '  <-- the view is running as its owner' ELSE '' END
  FROM vcounts v

UNION ALL
SELECT '4. every table has RLS enabled AND forced',
       CASE WHEN g.tables_unforced = 0 THEN 'PASS' ELSE 'FAIL' END,
       g.tables_unforced || ' table(s) with RLS off or unforced'
  FROM cfg g

UNION ALL
SELECT '5. every view sets security_invoker',
       CASE WHEN g.views_unsafe = 0 THEN 'PASS' ELSE 'FAIL' END,
       g.views_unsafe || ' view(s) without security_invoker'
  FROM cfg g

UNION ALL
SELECT '6. loler_public holds no table privilege',
       CASE WHEN g.public_readable = 0 THEN 'PASS' ELSE 'FAIL' END,
       g.public_readable || ' table(s) readable by loler_public'
  FROM cfg g

UNION ALL
SELECT 'RESULT',
       CASE WHEN (SELECT cu FROM role_now) = 'loler_app'
                 AND (SELECT SUM(n) FROM (SELECT n FROM counts UNION ALL SELECT n FROM vcounts) t) = 0
                 AND (SELECT tables_unforced + views_unsafe + public_readable FROM cfg) = 0
            THEN 'ALL 6 CHECKS PASSED'
            ELSE 'FAILED — DO NOT GO LIVE' END,
       CASE WHEN (SELECT cu FROM role_now) <> 'loler_app'
            THEN 'the role switch did not take — this run proves nothing; run the whole file'
            ELSE 'no tenant context yields no rows, and the app role is the one doing the counting' END;

COMMIT;
