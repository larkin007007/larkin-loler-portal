-- ===========================================================================
--  Migration 007 — Supabase shared-pooler compatibility.
--
--  Supabase's direct host (db.<ref>.supabase.co:5432) is IPv6-ONLY on Free and
--  Pro. The shared pooler is IPv4-only on every plan. Vercel serverless
--  functions cannot reach an IPv6-only endpoint, so a Vercel deployment MUST go
--  through the pooler:
--
--      host     aws-0-eu-west-2.pooler.supabase.com
--      port     6543            (transaction mode) or 5432 (session mode)
--      user     loler_connector.<project-ref>
--      database postgres
--
--  Supabase docs: "If you connect as a custom role through the shared pooler,
--  the username is [ROLE].[PROJECT-REF]."
--
--  Two things are needed for that to work.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. The role must be allowed to connect, and to resolve its memberships.
-- ---------------------------------------------------------------------------
-- Supavisor's auth_query looks up the role's password verifier over a
-- short-lived backend connection. A custom role that holds no CONNECT on the
-- database, or no USAGE on the schema, is refused before the password is even
-- checked — which surfaces as a misleading "password authentication failed"
-- (28P01) or "Tenant or user not found".
--
-- GRANT on the current database, computed rather than hard-coded so this
-- migration runs on any database name (`postgres` on Supabase, `loler` locally).
DO $$
DECLARE
    db text := current_database();
BEGIN
    EXECUTE format('GRANT CONNECT ON DATABASE %I TO loler_connector', db);
    RAISE NOTICE 'granted CONNECT on % to loler_connector', db;
END $$;

-- loler_connector holds no table privileges of its own by design (Ch.13); it
-- still needs USAGE on the schema to resolve the roles it SET ROLEs into.
GRANT USAGE ON SCHEMA public TO loler_connector;

-- The two working roles are NOLOGIN and entered only via SET ROLE, but Supavisor
-- resolves the API roles separately; make sure they can be found.
GRANT USAGE ON SCHEMA public TO loler_app;
GRANT USAGE ON SCHEMA public TO loler_auth;


-- ---------------------------------------------------------------------------
-- 2. Supabase's auto-granted API roles must not reach anything.
-- ---------------------------------------------------------------------------
-- On Supabase the `public` schema carries default privileges that grant
-- `anon` and `authenticated` access to new tables. Those roles do not exist on
-- a plain cluster, so this block is written to be a no-op there.
--
-- The Data API was left disabled at project creation (see README-DEPLOY.md
-- §1.1), but belt and braces: revoke anything the default privileges gave
-- them, so that even if the Data API is switched on later the tables are
-- unreachable. Everything is behind row-level security regardless — this makes
-- sure there is no path that skips it.
DO $$
DECLARE
    r text;
    t record;
BEGIN
    FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
        IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
            RAISE NOTICE 'revoking % from all tables in public', r;
            FOR t IN
                SELECT c.relname
                  FROM pg_class c
                  JOIN pg_namespace s ON s.oid = c.relnamespace
                 WHERE s.nspname = 'public' AND c.relkind IN ('r','v')
            LOOP
                EXECUTE format('REVOKE ALL ON TABLE public.%I FROM %I', t.relname, r);
            END LOOP;
            EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
            EXECUTE format('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM %I', r);
        ELSE
            RAISE NOTICE 'role % does not exist here — nothing to revoke', r;
        END IF;
    END LOOP;
END $$;

-- The public-status function must remain executable by loler_public only.
-- It is SECURITY DEFINER and returns a fixed seven-column list; that is the
-- one door an anonymous visitor may use, and it must not be widened.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc p
                 JOIN pg_namespace s ON s.oid = p.pronamespace
                WHERE s.nspname = 'public' AND p.proname = 'public_asset_status') THEN
        REVOKE ALL ON FUNCTION public.public_asset_status(text) FROM PUBLIC;
        GRANT EXECUTE ON FUNCTION public.public_asset_status(text) TO loler_public;
    END IF;
END $$;


-- ---------------------------------------------------------------------------
-- 3. Assert what this migration claims.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    db text := current_database();
    ok boolean;
BEGIN
    SELECT has_database_privilege('loler_connector', db, 'CONNECT') INTO ok;
    IF NOT ok THEN
        RAISE EXCEPTION 'migration 007: loler_connector still cannot CONNECT to %', db;
    END IF;

    SELECT has_schema_privilege('loler_connector', 'public', 'USAGE') INTO ok;
    IF NOT ok THEN
        RAISE EXCEPTION 'migration 007: loler_connector still cannot USE schema public';
    END IF;

    -- loler_connector must still hold no table privilege of its own. If this
    -- ever fails, the NOINHERIT design has been undermined.
    SELECT has_table_privilege('loler_connector', 'public.assets', 'SELECT') INTO ok;
    IF ok THEN
        RAISE EXCEPTION 'migration 007: loler_connector can SELECT assets directly — it must not';
    END IF;

    RAISE NOTICE 'migration 007 applied: pooler-compatible grants, no direct table privilege';
END $$;
