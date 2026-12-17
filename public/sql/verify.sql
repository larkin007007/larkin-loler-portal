-- ===========================================================================
--  VERIFY — run after all 8 cards, in the SQL Editor, as postgres.
--
--  Read-only. Safe to run any number of times. Paste the whole thing as ONE
--  query and press Run: it returns five result sets.
--
--  Every row must pass. Anything else is a stop-and-report.
-- ===========================================================================


-- 1. The four roles exist, with the right security attributes.
--    loler_connector is the ONLY one that may log in, and none of them may be
--    superuser or bypass RLS — that is the whole basis of tenant isolation.
--
-- Guard first: if a previous run left this connection switched to loler_app
-- (SET LOCAL ROLE inside a transaction that was never closed), every count
-- below is read by the wrong role and comes out too low.
RESET ROLE;

SELECT
    rolname,
    rolsuper     AS is_superuser,
    rolbypassrls AS bypasses_rls,
    rolcanlogin  AS can_login,
    rolinherit   AS inherits,
    CASE
      WHEN rolsuper OR rolbypassrls      THEN 'FAIL — must not be superuser or bypass RLS'
      WHEN rolname = 'loler_connector'
           AND NOT rolcanlogin           THEN 'FAIL — connector must be able to log in'
      WHEN rolname = 'loler_connector'
           AND rolinherit                THEN 'FAIL — connector must be NOINHERIT'
      WHEN rolname <> 'loler_connector'
           AND rolcanlogin               THEN 'FAIL — only the connector may log in'
      ELSE 'PASS'
    END AS verdict
  FROM pg_roles
 WHERE rolname IN ('loler_connector','loler_app','loler_auth','loler_public')
 ORDER BY rolname;


-- 2. Membership. The connector must be a member of all three working roles —
--    that is how a request assumes a role with SET ROLE.
SELECT
    r.rolname AS connector_is_member_of,
    CASE WHEN am.member IS NULL THEN 'FAIL — membership missing' ELSE 'PASS' END AS verdict
  FROM (VALUES ('loler_app'),('loler_auth'),('loler_public')) AS want(role_name)
  JOIN pg_roles r ON r.rolname = want.role_name
  LEFT JOIN pg_auth_members am
         ON am.roleid = r.oid
        AND am.member = (SELECT oid FROM pg_roles WHERE rolname = 'loler_connector')
 ORDER BY 1;


-- 3. EVERY table in public must have RLS enabled AND forced.
--    FORCE is what makes it apply to the table owner too.
SELECT
    count(*)                                                AS tables_in_public,
    count(*) FILTER (WHERE c.relrowsecurity)                AS rls_enabled,
    count(*) FILTER (WHERE c.relforcerowsecurity)           AS rls_forced,
    CASE WHEN count(*) = count(*) FILTER (WHERE c.relrowsecurity AND c.relforcerowsecurity)
         THEN 'PASS' ELSE 'FAIL — a table is unprotected: ' ||
              string_agg(c.relname, ', ') FILTER (WHERE NOT (c.relrowsecurity AND c.relforcerowsecurity))
    END                                                     AS verdict
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'r';


-- 4. EVERY view must be security_invoker. A view runs as its OWNER otherwise,
--    and a view owned by postgres bypasses RLS completely — this was a real
--    cross-tenant leak in this schema (4 assets incl. every public_token).
SELECT
    c.relname                                        AS view_name,
    coalesce(array_to_string(c.reloptions, ','), '') AS options,
    CASE WHEN 'security_invoker=true' = ANY (coalesce(c.reloptions, ARRAY[]::text[]))
         THEN 'PASS' ELSE 'FAIL — this view bypasses RLS' END AS verdict
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
 WHERE n.nspname = 'public' AND c.relkind = 'v'
 ORDER BY 1;


-- 5. The two SECURITY DEFINER functions must be owned by a role that can see
--    through RLS (superuser or BYPASSRLS), or every QR token would silently
--    return zero rows. And loler_public must hold no table privilege at all.
SELECT
    p.proname                                            AS function_name,
    pg_get_userbyid(p.proowner)                          AS owner,
    CASE WHEN r.rolsuper OR r.rolbypassrls
         THEN 'PASS' ELSE 'FAIL — owner cannot see through FORCE RLS' END AS verdict
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace
  JOIN pg_roles r ON r.rolname = pg_get_userbyid(p.proowner)
 WHERE n.nspname = 'public'
   AND p.proname IN ('public_asset_status','public_request_record')
 ORDER BY 1;

SELECT
    t.table_name,
    has_table_privilege('loler_public', 'public.'||t.table_name, 'SELECT') AS public_can_read,
    CASE WHEN has_table_privilege('loler_public', 'public.'||t.table_name, 'SELECT')
         THEN 'FAIL — loler_public must hold no table privilege'
         ELSE 'PASS' END AS verdict
  FROM information_schema.tables t
 WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
 ORDER BY 1;
