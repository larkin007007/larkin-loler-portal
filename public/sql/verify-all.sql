-- ===========================================================================
--  VERIFY (one statement) — paste the whole thing, press Run, get ONE table.
--
--  Read-only. Safe to run any number of times. Run in the SQL Editor.
--
--  Every row's verdict must say PASS. Read the "detail" column to see what was
--  actually found — the numbers are there, not just the word PASS.
--
--  This is one single statement on purpose. verify.sql has six separate
--  statements, which is fine in Supabase (it runs the whole batch) but some
--  editors only run the statement the cursor is in. One statement cannot be
--  mis-run.
-- ===========================================================================

-- Defensive: an earlier run of `SET LOCAL ROLE loler_app` inside a transaction
-- that was never closed leaves this connection switched to the app role, and
-- the counts below are then read by the wrong role. Running in that state
-- reports "0 of 18 tables readable by loler_public" as "0 of 15" —
-- has_table_privilege() silently skips objects the current role cannot see.
-- RESET ROLE costs nothing on a clean session.
RESET ROLE;

WITH
roles AS (
    SELECT rolname, rolsuper, rolbypassrls, rolcanlogin, rolinherit
      FROM pg_roles
     WHERE rolname IN ('loler_connector','loler_app','loler_auth','loler_public')
),
chk_roles AS (
    SELECT
        '1. roles exist (expect 4)' AS check_name,
        CASE WHEN count(*) = 4 THEN 'PASS' ELSE 'FAIL' END AS verdict,
        coalesce(string_agg(rolname, ', ' ORDER BY rolname), 'none') AS detail
      FROM roles
),
chk_attrs AS (
    SELECT
        '2. no role is superuser or bypasses RLS' AS check_name,
        CASE WHEN count(*) FILTER (WHERE rolsuper OR rolbypassrls) = 0
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        count(*) FILTER (WHERE rolsuper OR rolbypassrls)::text
          || ' of ' || count(*) || ' carry rolsuper/BYPASSRLS'
          || coalesce(' — ' || string_agg(rolname, ', ')
                      FILTER (WHERE rolsuper OR rolbypassrls), '') AS detail
      FROM roles
),
chk_login AS (
    SELECT
        '3. only loler_connector can log in' AS check_name,
        CASE WHEN count(*) FILTER (WHERE rolcanlogin AND rolname <> 'loler_connector') = 0
              AND count(*) FILTER (WHERE rolcanlogin AND rolname =  'loler_connector') = 1
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'can_login: ' || coalesce(string_agg(rolname, ', ') FILTER (WHERE rolcanlogin), 'none') AS detail
      FROM roles
),
chk_inherit AS (
    SELECT
        '4. connector is NOINHERIT' AS check_name,
        CASE WHEN count(*) = 1 AND bool_and(NOT rolinherit) THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'rolinherit = ' || coalesce(string_agg(rolinherit::text, ','), 'missing') AS detail
      FROM roles WHERE rolname = 'loler_connector'
),
chk_member AS (
    SELECT
        '5. connector is a member of all 3 working roles' AS check_name,
        CASE WHEN count(*) = 3 THEN 'PASS' ELSE 'FAIL' END AS verdict,
        count(*)::text || ' of 3 memberships: '
          || coalesce(string_agg(want.role_name, ', '), 'none') AS detail
      FROM (VALUES ('loler_app'),('loler_auth'),('loler_public')) AS want(role_name)
      JOIN pg_roles r ON r.rolname = want.role_name
      JOIN pg_auth_members am
        ON am.roleid = r.oid
       AND am.member = (SELECT oid FROM pg_roles WHERE rolname = 'loler_connector')
),
chk_tables AS (
    SELECT
        '6. every table has RLS enabled AND forced' AS check_name,
        CASE WHEN count(*) = count(*) FILTER (WHERE c.relrowsecurity AND c.relforcerowsecurity)
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        count(*) FILTER (WHERE c.relrowsecurity AND c.relforcerowsecurity)::text
          || ' of ' || count(*) || ' tables'
          || coalesce(' — unprotected: ' || string_agg(c.relname, ', ')
                      FILTER (WHERE NOT (c.relrowsecurity AND c.relforcerowsecurity)), '') AS detail
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'r'
),
chk_views AS (
    SELECT
        '7. every view sets security_invoker' AS check_name,
        CASE WHEN count(*) = count(*) FILTER (WHERE 'security_invoker=true' = ANY (coalesce(c.reloptions, ARRAY[]::text[])))
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        count(*) FILTER (WHERE 'security_invoker=true' = ANY (coalesce(c.reloptions, ARRAY[]::text[])))::text
          || ' of ' || count(*) || ' views'
          || coalesce(' — leaking: ' || string_agg(c.relname, ', ')
                      FILTER (WHERE NOT ('security_invoker=true' = ANY (coalesce(c.reloptions, ARRAY[]::text[])))), '') AS detail
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind = 'v'
),
chk_definer AS (
    SELECT
        '8. SECURITY DEFINER functions owned by a role that sees through RLS' AS check_name,
        CASE WHEN count(*) = 2 AND bool_and(r.rolsuper OR r.rolbypassrls)
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        count(*)::text || ' of 2 functions; owners: '
          || coalesce(string_agg(DISTINCT pg_get_userbyid(p.proowner), ', '), 'missing') AS detail
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_roles r ON r.rolname = pg_get_userbyid(p.proowner)
     WHERE n.nspname = 'public' AND p.proname IN ('public_asset_status','public_request_record')
),
chk_public_priv AS (
    SELECT
        '9. loler_public holds no table privilege' AS check_name,
        CASE WHEN count(*) FILTER (WHERE has_table_privilege('loler_public', 'public.'||t.table_name, 'SELECT')) = 0
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        count(*) FILTER (WHERE has_table_privilege('loler_public', 'public.'||t.table_name, 'SELECT'))::text
          || ' of ' || count(*) || ' tables readable by loler_public' AS detail
      FROM information_schema.tables t
     WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
),
chk_policies AS (
    SELECT
        '10. policies exist' AS check_name,
        CASE WHEN count(*) > 0 THEN 'PASS' ELSE 'FAIL' END AS verdict,
        count(*)::text || ' policies across ' || count(DISTINCT tablename)::text || ' tables' AS detail
      FROM pg_policies WHERE schemaname = 'public'
),
chk_triggers AS (
    SELECT
        '11. append-only triggers exist' AS check_name,
        CASE WHEN count(*) >= 3 THEN 'PASS' ELSE 'FAIL' END AS verdict,
        coalesce(string_agg(tgname, ', ' ORDER BY tgname), 'none') AS detail
      FROM pg_trigger WHERE NOT tgisinternal
),
-- 12. THE LOGIN PATH. A policy is not a privilege: migration 003 created the
--     users_auth_lookup POLICY but never granted SELECT on `users` to
--     loler_auth, so on a database built from the files every sign-in threw
--     "permission denied for table users" — a 500 on the very first login,
--     for every account. The development database had the grant applied by
--     hand, which is why it worked locally and nowhere else.
--
--     Both halves are checked: the grant (or the query errors) and the policy
--     (or the query returns zero rows and every password is "incorrect").
chk_auth_lookup AS (
    SELECT
        '12. loler_auth can perform the pre-auth user lookup' AS check_name,
        CASE WHEN has_table_privilege('loler_auth', 'public.users', 'SELECT')
              AND EXISTS (SELECT 1 FROM pg_policies
                           WHERE schemaname = 'public' AND tablename = 'users'
                             AND policyname = 'users_auth_lookup')
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'SELECT on users: ' ||
          CASE WHEN has_table_privilege('loler_auth', 'public.users', 'SELECT')
               THEN 'granted' ELSE 'MISSING (every sign-in 500s)' END
        || ' · policy users_auth_lookup: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                             WHERE schemaname = 'public' AND tablename = 'users'
                               AND policyname = 'users_auth_lookup')
               THEN 'present' ELSE 'MISSING (every password "incorrect")' END
        || ' · tenant tables still denied: ' ||
          CASE WHEN has_table_privilege('loler_auth', 'public.assets', 'SELECT')
               THEN 'NO — assets readable!' ELSE 'yes' END AS detail
),
-- 13. PRIVILEGE ESCALATION. Same class of bug as 12, different shape: a policy
--     decides *which rows*, and a policy written FOR ALL decides that for
--     every command at once. `users_isolation` was FOR ALL with is_staff() in
--     it, and is_staff() includes 'examiner' — so an examiner could run
--     UPDATE users SET role='platform_admin' and become platform owner.
--     Measured: UPDATE 1, accepted.
--
--     Migration 009 splits users into SELECT/INSERT/UPDATE/DELETE policies,
--     makes writes administrator-only, and adds users_guard_privileged_columns
--     so a future policy edit cannot quietly re-open it.
--
--     A remaining FOR ALL policy on users is the signature of the hole.
chk_no_escalation AS (
    SELECT
        '13. an examiner cannot promote themselves to platform_admin' AS check_name,
        CASE WHEN NOT EXISTS (
                  SELECT 1 FROM pg_policies
                   WHERE schemaname = 'public' AND tablename = 'users' AND cmd = 'ALL')
              AND EXISTS (
                  SELECT 1 FROM pg_trigger
                   WHERE tgname = 'users_guard_privileged_columns'
                     AND tgrelid = 'public.users'::regclass)
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'FOR ALL policies on users: ' ||
          (SELECT count(*)::text FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'users' AND cmd = 'ALL')
          || ' (0 = reads and writes split) · '
          || 'guard trigger: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM pg_trigger
                             WHERE tgname = 'users_guard_privileged_columns'
                               AND tgrelid = 'public.users'::regclass)
               THEN 'present' ELSE 'MISSING (an examiner can promote themselves)' END
          || ' · write policies: ' ||
          (SELECT count(*)::text FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'users' AND cmd <> 'SELECT') AS detail
),
chk_signatory AS (
    SELECT
        '14. the signatory designation exists and is staff-only' AS check_name,
        CASE WHEN EXISTS (
                  SELECT 1 FROM information_schema.columns
                   WHERE table_schema = 'public' AND table_name = 'users'
                     AND column_name = 'can_sign_certificates')
              AND EXISTS (
                  SELECT 1 FROM pg_constraint
                   WHERE conname = 'signatory_must_be_staff'
                     AND conrelid = 'public.users'::regclass)
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'column: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM information_schema.columns
                             WHERE table_schema = 'public' AND table_name = 'users'
                               AND column_name = 'can_sign_certificates')
               THEN 'present' ELSE 'MISSING (010 not applied)' END
          || ' · staff-only CHECK: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM pg_constraint
                             WHERE conname = 'signatory_must_be_staff'
                               AND conrelid = 'public.users'::regclass)
               THEN 'present' ELSE 'MISSING (a customer user could be a signatory)' END
          || ' · signatories: ' ||
          (SELECT count(*)::text FROM users WHERE can_sign_certificates) AS detail
),
chk_wipe AS (
    SELECT
        '15. the organisation wipe is platform-admin only' AS check_name,
        CASE WHEN
              (SELECT count(*) FROM pg_proc p
                WHERE p.pronamespace = 'public'::regnamespace
                  AND p.proname IN ('wipe_organisation','wipe_preview')
                  AND p.prosecdef) = 2
              AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_roles r ON r.rolname = pg_get_userbyid(p.proowner)
                           WHERE p.pronamespace = 'public'::regnamespace
                             AND p.proname = 'wipe_organisation'
                             AND (r.rolsuper OR r.rolbypassrls))
              -- has_function_privilege(text) RAISES if the function is absent, and a
              -- raise aborts the whole report — so every one of these is guarded on
              -- existence. Migration 011 had not been run on the live database when
              -- this was first pointed at it, and an unguarded call meant the report
              -- failed to run AT ALL instead of reporting check 15 as FAIL. A
              -- verification script that dies on the thing it is meant to find is
              -- worse than no script.
              AND (to_regprocedure('public.wipe_organisation(uuid,text)') IS NULL
                   OR NOT has_function_privilege('loler_public','wipe_organisation(uuid, text)','EXECUTE'))
              AND (to_regprocedure('public.wipe_organisation(uuid,text)') IS NULL
                   OR NOT has_function_privilege('loler_auth','wipe_organisation(uuid, text)','EXECUTE'))
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'SECURITY DEFINER functions: ' ||
          (SELECT count(*)::text FROM pg_proc p
            WHERE p.pronamespace = 'public'::regnamespace
              AND p.proname IN ('wipe_organisation','wipe_preview') AND p.prosecdef)
          || ' of 2 · anonymous can execute: ' ||
          CASE WHEN to_regprocedure('public.wipe_organisation(uuid,text)') IS NOT NULL
                AND has_function_privilege('loler_public','wipe_organisation(uuid, text)','EXECUTE')
               THEN 'YES (revoke immediately)' ELSE 'no' END
          || ' · triggers enabled: ' ||
          (SELECT count(*)::text FROM pg_trigger
            WHERE NOT tgisinternal AND tgenabled = 'O'
              AND tgname IN ('inspections_append_only','audit_append_only',
                             'inspection_reviews_append_only','documents_protect_certificates'))
          || ' of 4'
          -- Say plainly what is missing, because "FAIL" alone does not tell you
          -- which migration to run.
          || CASE WHEN NOT EXISTS (SELECT 1 FROM pg_proc p
                                    WHERE p.pronamespace = 'public'::regnamespace
                                      AND p.proname = 'wipe_organisation')
                  THEN ' · wipe_organisation() DOES NOT EXIST — run migration 011'
                  ELSE '' END AS detail
),
chk_branding AS (
    SELECT
        '16. organisation branding is administrator-write only' AS check_name,
        CASE WHEN
              -- the old FOR ALL policy must be gone: it let a customer write the tenant row
              NOT EXISTS (SELECT 1 FROM pg_policies
                           WHERE schemaname = 'public' AND tablename = 'organisations'
                             AND policyname = 'org_isolation')
              AND EXISTS (SELECT 1 FROM pg_trigger
                           WHERE tgname = 'organisations_guard_writes'
                             AND tgrelid = 'public.organisations'::regclass)
              AND EXISTS (SELECT 1 FROM pg_constraint
                           WHERE conname = 'brand_json_is_tenant_theme'
                             AND conrelid = 'public.organisations'::regclass)
              -- status colours are platform-fixed
              -- a status recode must be refused in the vocabulary the shipped
              -- design uses (--ok/--warn/--bad/--info), not just in theory
              AND NOT brand_json_is_tenant_theme('{"ok":"#00aa00"}'::jsonb)
              AND NOT brand_json_is_tenant_theme('{"bad":"#00aa00"}'::jsonb)
              AND brand_json_is_tenant_theme('{"brand":"#e3000f","logo_url":"/l.png"}'::jsonb)
              AND EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_schema = 'public' AND table_name = 'users'
                             AND column_name = 'density')
              AND EXISTS (SELECT 1 FROM information_schema.columns
                           WHERE table_schema = 'public' AND table_name = 'users'
                             AND column_name = 'theme')
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'policies on organisations: ' ||
          (SELECT count(*)::text FROM pg_policies
            WHERE schemaname = 'public' AND tablename = 'organisations')
          || ' (' || (SELECT string_agg(policyname || ':' || cmd, ', ' ORDER BY policyname)
                        FROM pg_policies
                       WHERE schemaname = 'public' AND tablename = 'organisations') || ')'
          || ' · guard trigger: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM pg_trigger
                             WHERE tgname = 'organisations_guard_writes'
                               AND tgrelid = 'public.organisations'::regclass)
               THEN 'present' ELSE 'MISSING (a customer can edit the tenant)' END
          || ' · status recolour blocked: ' ||
          CASE WHEN brand_json_is_tenant_theme('{"ok":"#00aa00"}'::jsonb)
               THEN 'NO (a tenant could make a failing asset look like it passed)'
               ELSE 'yes' END
          || ' · per-user preference columns: ' ||
          (SELECT string_agg(column_name, ', ' ORDER BY column_name)
             FROM information_schema.columns
            WHERE table_schema = 'public' AND table_name = 'users'
              AND column_name IN ('density', 'theme'))
          || ' · themes allowed: ' ||
          (SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname='users_theme_check')
            AS detail
),
chk_untested AS (
    SELECT
        '17. an unexamined asset never claims to be in test' AS check_name,
        CASE WHEN
              -- the fifth state is in the vocabulary
              EXISTS (SELECT 1 FROM pg_constraint
                       WHERE conname = 'assets_status_check'
                         AND conrelid = 'public.assets'::regclass
                         AND pg_get_constraintdef(oid) LIKE '%never_tested%')
              -- and it is what a new row gets, so the register cannot assert an
              -- examination nobody has done
              AND (SELECT column_default FROM information_schema.columns
                    WHERE table_schema='public' AND table_name='assets'
                      AND column_name='status') LIKE '%never_tested%'
              -- no row currently claims in_test with nothing behind it
              AND NOT EXISTS (
                    SELECT 1 FROM assets a
                     WHERE a.status = 'in_test'
                       AND a.last_examined_at IS NULL
                       AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.asset_id = a.id))
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'status default: ' ||
          coalesce((SELECT column_default FROM information_schema.columns
                     WHERE table_schema='public' AND table_name='assets'
                       AND column_name='status'), 'MISSING')
          || ' · rows claiming in_test with no examination: ' ||
          (SELECT count(*)::text FROM assets a
            WHERE a.status = 'in_test'
              AND a.last_examined_at IS NULL
              AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.asset_id = a.id))
          || ' · assets insertable by: ' ||
          coalesce((SELECT string_agg(policyname, ', ')
                      FROM pg_policies
                     WHERE schemaname = 'public' AND tablename = 'assets'
                       AND cmd = 'INSERT'), 'nobody')
          || ' · examiner may insert: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                             WHERE schemaname='public' AND tablename='assets'
                               AND cmd='INSERT' AND with_check LIKE '%examiner%')
               THEN 'yes' ELSE 'no' END
          || ' · examiner may edit/delete: ' ||
          CASE WHEN EXISTS (SELECT 1 FROM pg_policies
                             WHERE schemaname='public' AND tablename='assets'
                               AND cmd IN ('UPDATE','DELETE')
                               AND coalesce(with_check, qual) LIKE '%examiner%')
               THEN 'YES — must be no' ELSE 'no' END
            AS detail
),
chk_photo AS (
    SELECT
        '18. the public page shows an identification photo and never a defect photo' AS check_name,
        CASE WHEN
              -- the thumbnail columns exist
              (SELECT count(*) FROM information_schema.columns
                WHERE table_schema='public' AND table_name='documents'
                  AND column_name IN ('thumbnail_key','thumbnail_bytes')) = 2
              -- the public photo path is a SECURITY DEFINER function, like the status read
              AND EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                           WHERE n.nspname='public' AND p.proname='public_asset_photo'
                             AND p.prosecdef)
              -- reachable by the anonymous role and nothing wider
              -- (guarded on existence: has_function_privilege() raises if the
              -- function is absent, and a raise aborts the whole report)
              AND (to_regprocedure('public.public_asset_photo(text)') IS NULL
                   OR has_function_privilege('loler_public','public_asset_photo(text)','EXECUTE'))
              AND (to_regprocedure('public.public_asset_photo(text)') IS NULL
                   OR NOT has_function_privilege('public','public_asset_photo(text)','EXECUTE'))
              -- ASSET photos only: never an inspection defeat photo
              AND (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname='public' AND p.proname='public_asset_photo') LIKE '%owner_asset_id%'
              AND (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname='public' AND p.proname='public_asset_photo') NOT LIKE '%owner_inspection_id%'
              -- and it honours the customer public toggle
              AND (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                    WHERE n.nspname='public' AND p.proname='public_asset_photo') LIKE '%public_visibility_override%'
             THEN 'PASS' ELSE 'FAIL' END AS verdict,
        'thumbnail columns: ' ||
          (SELECT count(*)::text FROM information_schema.columns
            WHERE table_schema='public' AND table_name='documents'
              AND column_name IN ('thumbnail_key','thumbnail_bytes')) || ' of 2'
          || ' · public_asset_photo(): ' ||
          CASE WHEN EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                             WHERE n.nspname='public' AND p.proname='public_asset_photo' AND p.prosecdef)
               THEN 'SECURITY DEFINER' ELSE 'MISSING or not definer' END
          || ' · anonymous may execute: ' ||
          CASE WHEN to_regprocedure('public.public_asset_photo(text)') IS NOT NULL
                AND has_function_privilege('loler_public','public_asset_photo(text)','EXECUTE')
               THEN 'yes' ELSE 'no' END
          || ' · selects owner_asset_id: ' ||
          CASE WHEN (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                      WHERE n.nspname='public' AND p.proname='public_asset_photo')
                    LIKE '%owner_asset_id%'
               THEN 'yes' ELSE 'no' END
          || ' · mentions owner_inspection_id: ' ||
          CASE WHEN (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                      WHERE n.nspname='public' AND p.proname='public_asset_photo')
                    LIKE '%owner_inspection_id%'
               THEN 'YES — must be no' ELSE 'no' END
          || ' · honours visibility toggle: ' ||
          CASE WHEN (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
                      WHERE n.nspname='public' AND p.proname='public_asset_photo')
                    LIKE '%public_visibility_override%'
               THEN 'yes' ELSE 'no' END
            AS detail
),
all_checks AS (
    SELECT * FROM chk_roles
    UNION ALL SELECT * FROM chk_attrs
    UNION ALL SELECT * FROM chk_login
    UNION ALL SELECT * FROM chk_inherit
    UNION ALL SELECT * FROM chk_member
    UNION ALL SELECT * FROM chk_tables
    UNION ALL SELECT * FROM chk_views
    UNION ALL SELECT * FROM chk_definer
    UNION ALL SELECT * FROM chk_public_priv
    UNION ALL SELECT * FROM chk_policies
    UNION ALL SELECT * FROM chk_triggers
    UNION ALL SELECT * FROM chk_auth_lookup
    UNION ALL SELECT * FROM chk_no_escalation
    UNION ALL SELECT * FROM chk_signatory
    UNION ALL SELECT * FROM chk_wipe
    UNION ALL SELECT * FROM chk_branding
    UNION ALL SELECT * FROM chk_untested
    UNION ALL SELECT * FROM chk_photo
)
SELECT check_name, verdict, detail FROM all_checks
UNION ALL
SELECT
    'RESULT',
    CASE WHEN (SELECT count(*) FROM all_checks WHERE verdict = 'FAIL') = 0
         THEN 'ALL 18 CHECKS PASSED' ELSE 'FAILURES PRESENT — STOP' END,
    (SELECT count(*) FROM all_checks WHERE verdict = 'FAIL')::text || ' failure(s)' ;
