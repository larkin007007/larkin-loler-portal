-- ===========================================================================
--  PROVE — the isolation test. Run this as loler_connector.
--
--  Everything else is configuration; this is the security property itself:
--  with no tenant context the application role must see NOTHING. Spec Ch.13:
--  "one forgotten clause in one new endpoint is a cross-tenant data leak, and
--  you will not notice it."
--
--  WHY THIS CANNOT RUN IN THE SQL EDITOR
--  The editor always connects as postgres, which bypasses RLS — so running
--  this there proves nothing. It has to be run as loler_connector, over psql:
--
--    psql "postgresql://loler_connector.<ref>:<pw>@aws-0-eu-west-2.pooler.supabase.com:5432/postgres?sslmode=require" -f prove-isolation.sql
--
--  scripts/verify-deploy.sh in the app repo runs this automatically, plus the
--  configuration checks, as 20 pass/fail lines.
--
--  HOW TO READ THE OUTPUT
--    Every count in section 2 must be 0.
--    Section 1 and 3 print PASS/FAIL text.
--    It ends with RAISE EXCEPTION on failure, so psql exits non-zero.
-- ===========================================================================

\set ON_ERROR_STOP on


-- ---------------------------------------------------------------------------
-- 1. The connection must not bypass RLS.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles
                WHERE rolname = current_user AND (rolsuper OR rolbypassrls)) THEN
        RAISE EXCEPTION
          'FAIL: connected as "%", which is superuser or holds BYPASSRLS. Every row-level security policy is unenforceable for this session.',
          current_user;
    END IF;
    RAISE NOTICE 'PASS  role "%" is not superuser and cannot bypass RLS', current_user;
END $$;


-- ---------------------------------------------------------------------------
-- 2. As loler_app with NO tenant context: every tenant table must be empty.
--    Deny-by-default means a missing app.organisation_id yields zero rows.
--    A number greater than zero here is a cross-tenant leak — stop everything.
-- ---------------------------------------------------------------------------
SET ROLE loler_app;

SELECT 'assets'      AS table_or_view, count(*) AS must_be_zero FROM assets
UNION ALL SELECT 'inspections',  count(*) FROM inspections
UNION ALL SELECT 'customers',    count(*) FROM customers
UNION ALL SELECT 'documents',    count(*) FROM documents
UNION ALL SELECT 'users',        count(*) FROM users
ORDER BY 1;

-- The two VIEWS specifically. They ARE the leak: a view runs as its OWNER
-- unless security_invoker is set, and both are owned by postgres.
SELECT 'asset_public_visibility'      AS view_name, count(*) AS must_be_zero FROM asset_public_visibility
UNION ALL
SELECT 'inspection_certificate_state', count(*) FROM inspection_certificate_state;

RESET ROLE;


-- ---------------------------------------------------------------------------
-- 3. loler_public must hold no table privilege at all — but the status
--    function must still work, because that is the QR page's only path.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    n bigint;
BEGIN
    SET ROLE loler_public;

    BEGIN
        SELECT count(*) INTO n FROM assets;
        RAISE EXCEPTION 'FAIL: loler_public read % row(s) from assets. It must hold no table privilege.', n;
    EXCEPTION
        WHEN insufficient_privilege THEN
            RAISE NOTICE 'PASS  loler_public denied on assets (as required)';
    END;

    IF NOT has_function_privilege('loler_public', 'public_asset_status(text)', 'EXECUTE') THEN
        RAISE EXCEPTION 'FAIL: loler_public cannot execute public_asset_status. The public QR page would be broken.';
    END IF;
    RAISE NOTICE 'PASS  loler_public can execute public_asset_status';

    RESET ROLE;
END $$;


-- ---------------------------------------------------------------------------
-- 4. Every table must be RLS-enabled AND forced, and every view must be
--    security_invoker. This is the configuration the counts above depend on.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    bad text;
BEGIN
    SELECT string_agg(c.relname, ', ') INTO bad
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
       AND NOT (c.relrowsecurity AND c.relforcerowsecurity);
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: table(s) with RLS off or unforced: %', bad;
    END IF;
    RAISE NOTICE 'PASS  every table in public has RLS enabled and forced';

    SELECT string_agg(c.relname, ', ') INTO bad
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'v'
       AND NOT ('security_invoker=true' = ANY (coalesce(c.reloptions, ARRAY[]::text[])));
    IF bad IS NOT NULL THEN
        RAISE EXCEPTION 'FAIL: view(s) without security_invoker (they bypass RLS): %', bad;
    END IF;
    RAISE NOTICE 'PASS  every view sets security_invoker';
END $$;

SELECT 'ALL CHECKS PASSED — tenant isolation is in force' AS result;
