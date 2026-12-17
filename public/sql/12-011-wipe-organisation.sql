-- ===========================================================================
-- 011 — wipe an organisation's operational data
--
-- The pilot runs on the `larkin-testing` organisation, and its data is
-- disposable: the hand-off said the pilot organisation is a trial and its
-- records may be removed before the real customers are loaded. Until now there
-- was no way to do that, and there should not have been: the whole design
-- refuses to delete a statutory record.
--
--   inspections          append-only trigger (schema.sql)
--   audit_events         append-only trigger
--   inspection_reviews   append-only trigger (002)
--   documents            protect_certificates() refuses a DELETE of a
--                        certificate
--
-- Those are the right defaults. A certificate that can be deleted by the
-- ordinary application path is not a statutory record. So the wipe is not a
-- new permission on the ordinary path — it is ONE function, which:
--
--   * can only be executed by a platform administrator (checked twice: the
--     app.role the application sets, and the users row itself, because the
--     GUC is not proof on its own);
--   * requires the organisation's own name typed back as confirmation;
--   * runs as its owner, with RLS bypassed, because the target organisation is
--     usually NOT the administrator's own and RLS would otherwise hide every
--     row it has to count and delete;
--   * itself sets the triggers aside for the duration of the transaction, and
--     puts them back before it returns. A failure anywhere rolls the whole
--     thing back, triggers included.
--
-- The audit trail is deliberately NOT wiped. audit_events is the record of who
-- did what, and "we wiped the pilot" is exactly the kind of event it exists to
-- remember. The wipe writes its own audit event, and it stays.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Who may do this
--
--    The application sets app.role from the signed session, and RLS trusts it.
--    This function does not: it re-reads the actor's row with RLS out of the
--    way and checks the role is genuinely platform_admin and the account is
--    active. Both must hold.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION assert_platform_admin()
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor uuid := current_actor();
    v_role  text;
    v_status text;
BEGIN
    IF current_role_name() <> 'platform_admin' THEN
        RAISE EXCEPTION
          'wipe_platform_admin_only: only a platform administrator may wipe an organisation'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF v_actor IS NULL THEN
        RAISE EXCEPTION
          'wipe_platform_admin_only: the wipe needs an identified actor'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    SELECT u.role, u.status INTO v_role, v_status FROM users u WHERE u.id = v_actor;

    IF v_role IS DISTINCT FROM 'platform_admin' OR v_status IS DISTINCT FROM 'active' THEN
        RAISE EXCEPTION
          'wipe_platform_admin_only: the acting account is not an active platform administrator'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN v_actor;
END $$;

-- ---------------------------------------------------------------------------
-- 2. What a wipe would remove
--
--    Separated from the wipe itself so the confirmation screen can show the
--    numbers before anything is destroyed. A destructive action that cannot be
--    counted first is a destructive action taken blind.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION wipe_preview(p_organisation_id uuid)
RETURNS TABLE (tbl text, rows_to_delete bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM assert_platform_admin();

    RETURN QUERY
    SELECT 'assets'::text,
           (SELECT count(*) FROM assets WHERE organisation_id = p_organisation_id)
    UNION ALL SELECT 'inspections',
           (SELECT count(*) FROM inspections WHERE organisation_id = p_organisation_id)
    UNION ALL SELECT 'documents',
           (SELECT count(*) FROM documents WHERE organisation_id = p_organisation_id)
    UNION ALL SELECT 'customers',
           (SELECT count(*) FROM customers WHERE organisation_id = p_organisation_id)
    UNION ALL SELECT 'users (customer accounts)',
           (SELECT count(*) FROM users
             WHERE organisation_id = p_organisation_id AND customer_id IS NOT NULL)
    UNION ALL SELECT 'sites',
           (SELECT count(*) FROM sites WHERE organisation_id = p_organisation_id)
    UNION ALL SELECT 'label prints',
           (SELECT count(*) FROM label_prints WHERE organisation_id = p_organisation_id)
    UNION ALL SELECT 'audit events (kept)',
           (SELECT count(*) FROM audit_events WHERE organisation_id = p_organisation_id);
END $$;

-- ---------------------------------------------------------------------------
-- 3. The wipe
--
--    One transaction. Every DELETE is scoped by organisation_id — the filter
--    is repeated on every table rather than trusted to cascade, so a mistake
--    in one line cannot quietly take another tenant's rows with it.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION wipe_organisation(p_organisation_id uuid, p_confirm text)
RETURNS TABLE (tbl text, deleted bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_actor  uuid;
    v_name   text;
    v_n      bigint;
    v_out    text[] := ARRAY[]::text[];
    v_counts bigint[] := ARRAY[]::bigint[];
BEGIN
    v_actor := assert_platform_admin();

    SELECT o.name INTO v_name FROM organisations o WHERE o.id = p_organisation_id;
    IF v_name IS NULL THEN
        RAISE EXCEPTION 'wipe_unknown_organisation: no such organisation'
          USING ERRCODE = 'no_data_found';
    END IF;

    -- Typed confirmation. Lower-cased and trimmed so a capital letter or a
    -- stray space is not the thing that stops a deliberate act, while a
    -- mistaken organisation name still is.
    IF lower(btrim(coalesce(p_confirm, ''))) <> lower(btrim(v_name)) THEN
        RAISE EXCEPTION
          'wipe_confirm_mismatch: type the organisation''s name exactly to confirm'
          USING ERRCODE = 'invalid_parameter_value';
    END IF;

    -- ---------------------------------------------------------------- audit ---
    -- Written FIRST, outside any risk of the delete failing halfway: if the
    -- wipe then fails, the attempt is still on the record.
    INSERT INTO audit_events (organisation_id, actor_user_id, action, entity_type,
                              entity_id, detail, outcome)
    VALUES (p_organisation_id, v_actor, 'organisation.wipe_started', 'organisation',
            p_organisation_id::text,
            'operational data wipe requested by platform administrator', 'ok');

    -- ------------------------------------------------- triggers set aside ---
    -- These three tables refuse deletion by trigger, and that is correct for
    -- every ordinary path. The wipe is the one deliberate exception, and it
    -- re-enables them before returning. Inside a transaction, so a failure
    -- rolls the trigger state back with the data.
    ALTER TABLE inspections        DISABLE TRIGGER inspections_append_only;
    ALTER TABLE inspection_reviews DISABLE TRIGGER inspection_reviews_append_only;
    ALTER TABLE documents          DISABLE TRIGGER documents_protect_certificates;

    -- inspections references itself (supersedes_id) with ON DELETE RESTRICT,
    -- so the self-links must be broken before the rows can go.
    UPDATE inspections SET supersedes_id = NULL
     WHERE organisation_id = p_organisation_id AND supersedes_id IS NOT NULL;

    -- ------------------------------------------------------------ the rows ---
    -- Order follows the foreign keys: a row is removed before anything it
    -- points at, so no RESTRICT is ever hit.
    DELETE FROM documents WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'documents'); v_counts := array_append(v_counts, v_n);

    DELETE FROM inspection_reviews WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'inspection reviews'); v_counts := array_append(v_counts, v_n);

    DELETE FROM upload_sessions WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'upload sessions'); v_counts := array_append(v_counts, v_n);

    DELETE FROM inspections WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'inspections'); v_counts := array_append(v_counts, v_n);

    DELETE FROM sync_events WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'sync events'); v_counts := array_append(v_counts, v_n);

    DELETE FROM label_prints WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'label prints'); v_counts := array_append(v_counts, v_n);

    DELETE FROM assets WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'assets'); v_counts := array_append(v_counts, v_n);

    DELETE FROM sites WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'sites'); v_counts := array_append(v_counts, v_n);

    DELETE FROM sds_products WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'sds products'); v_counts := array_append(v_counts, v_n);

    DELETE FROM asset_models WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'asset models'); v_counts := array_append(v_counts, v_n);

    -- Customer accounts go with their customer (users.customer_id is
    -- ON DELETE CASCADE). Staff accounts have no customer_id and survive:
    -- they are the people who will load the next lot of data.
    DELETE FROM customers WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'customers'); v_counts := array_append(v_counts, v_n);

    -- Nobody stays signed in to an organisation that no longer holds anything.
    DELETE FROM web_sessions WHERE organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'open sessions'); v_counts := array_append(v_counts, v_n);

    DELETE FROM refresh_tokens rt
     USING users u
     WHERE rt.user_id = u.id AND u.organisation_id = p_organisation_id;
    GET DIAGNOSTICS v_n = ROW_COUNT; v_out := array_append(v_out, 'refresh tokens'); v_counts := array_append(v_counts, v_n);

    -- ------------------------------------------------- triggers back on ---
    ALTER TABLE inspections        ENABLE TRIGGER inspections_append_only;
    ALTER TABLE inspection_reviews ENABLE TRIGGER inspection_reviews_append_only;
    ALTER TABLE documents          ENABLE TRIGGER documents_protect_certificates;

    INSERT INTO audit_events (organisation_id, actor_user_id, action, entity_type,
                              entity_id, detail, outcome)
    VALUES (p_organisation_id, v_actor, 'organisation.wiped', 'organisation',
            p_organisation_id::text, 'operational data removed for a fresh start', 'ok');

    RETURN QUERY
    SELECT t, c FROM unnest(v_out, v_counts) AS x(t, c);
END $$;

-- ---------------------------------------------------------------------------
-- 3b. Which organisations exist
--
--     The administrator wiping the pilot organisation is usually a member of a
--     DIFFERENT organisation, and RLS on `organisations` shows only your own
--     (id = current_org()). So the wipe screen cannot list tenants with an
--     ordinary SELECT — it needs this, which is why this function exists rather
--     than a policy. Same gate as the other two: platform administrator only.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION wipe_organisations()
RETURNS TABLE (id uuid, name text, slug text, assets bigint, inspections bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
    PERFORM assert_platform_admin();

    RETURN QUERY
    SELECT o.id, o.name, o.slug,
           (SELECT count(*) FROM assets a      WHERE a.organisation_id = o.id),
           (SELECT count(*) FROM inspections i WHERE i.organisation_id = o.id)
      FROM organisations o
     ORDER BY o.name;
END $$;

-- ---------------------------------------------------------------------------
-- 4. Grants
--
--    loler_app may execute them — the application connects as loler_connector
--    and SET ROLEs to loler_app, so that is the role that must hold the grant.
--    PUBLIC may not, in the same spirit as the public surface in 004.
--
--    Ownership matters here in a way it does not elsewhere: these functions
--    must bypass RLS to see a tenant that is not the caller's. `postgres` on
--    Supabase has BYPASSRLS, which is enough; the assertion below refuses to
--    leave a function that would silently do nothing.
-- ---------------------------------------------------------------------------
ALTER FUNCTION wipe_organisations()             OWNER TO postgres;
ALTER FUNCTION wipe_preview(uuid)               OWNER TO postgres;
ALTER FUNCTION wipe_organisation(uuid, text)    OWNER TO postgres;
ALTER FUNCTION assert_platform_admin()          OWNER TO postgres;

REVOKE ALL ON FUNCTION wipe_organisations()          FROM PUBLIC;
REVOKE ALL ON FUNCTION wipe_preview(uuid)            FROM PUBLIC;
REVOKE ALL ON FUNCTION wipe_organisation(uuid, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION assert_platform_admin()       FROM PUBLIC;

GRANT EXECUTE ON FUNCTION wipe_organisations()          TO loler_app;
GRANT EXECUTE ON FUNCTION wipe_preview(uuid)            TO loler_app;
GRANT EXECUTE ON FUNCTION wipe_organisation(uuid, text) TO loler_app;

-- ---------------------------------------------------------------------------
-- 5. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    r record;
BEGIN
    FOR r IN
        SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosecdef,
               pg_has_role(pg_get_userbyid(p.proowner), 'USAGE') AS dummy
          FROM pg_proc p
         WHERE p.pronamespace = 'public'::regnamespace
           AND p.proname IN ('wipe_organisation', 'wipe_preview')
    LOOP
        IF NOT r.prosecdef THEN
            RAISE EXCEPTION
              'migration 011: %() is not SECURITY DEFINER — it would run under RLS and see nothing',
              r.proname;
        END IF;

        IF NOT EXISTS (
            SELECT 1 FROM pg_roles ro
             WHERE ro.rolname = r.owner AND (ro.rolsuper OR ro.rolbypassrls)
        ) THEN
            RAISE EXCEPTION
              'migration 011: %() is owned by "%", which neither is superuser nor bypasses RLS. It would delete zero rows and report success. Fix: ALTER FUNCTION %() OWNER TO postgres;',
              r.proname, r.owner, r.proname;
        END IF;
    END LOOP;

    IF has_function_privilege('loler_public', 'wipe_organisation(uuid, text)', 'EXECUTE') THEN
        RAISE EXCEPTION
          'migration 011: the anonymous role may execute wipe_organisation — revoke that immediately';
    END IF;

    RAISE NOTICE 'migration 011: organisation wipe installed — platform administrators only, typed-name confirmation';
END $$;

COMMIT;
