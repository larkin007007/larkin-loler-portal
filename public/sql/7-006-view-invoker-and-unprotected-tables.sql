-- ===========================================================================
--  Migration 006 — close two cross-tenant leaks found before deployment.
--
--  Both were introduced earlier and both are silent: every page returns 200,
--  login works, nothing logs. They only show up if you ask the database
--  directly.
--
--  ---------------------------------------------------------------------------
--  LEAK 1 — views bypass row-level security
--  ---------------------------------------------------------------------------
--  In Postgres a view runs with the privileges of its OWNER, not the caller.
--  Both views were created by the `postgres` superuser, so a query against
--  them runs as `postgres` and row-level security is not applied at all.
--
--  Measured before this migration, connected as `loler_connector`:
--
--      SET ROLE loler_app;                      -- no tenant context at all
--      SELECT count(*) FROM inspection_certificate_state;  -- 2 rows
--      SELECT count(*) FROM asset_public_visibility;       -- 4 rows
--
--  `asset_public_visibility` also exposes `public_token` — the opaque value
--  that resolves the public status page. Leaking it means anyone who can
--  reach the application role can enumerate every asset's public URL.
--
--  `SECURITY INVOKER` makes the view run as the caller, so the RLS policies on
--  the underlying tables apply. This is the correct setting for both views:
--  neither needs elevated privilege — they are conveniences, not privilege
--  boundaries.
--
--  NOTE ON `public_asset_status()`: that function is SECURITY DEFINER
--  deliberately, and stays that way. It is the public path's whole point —
--  `loler_public` holds no table privileges and may call exactly that one
--  function, which returns a fixed seven-column list. It is not a leak; it is
--  the only door, and it is the size of a keyhole. `inspection_certificate_state`
--  and `asset_public_visibility` are different: they are queried by the
--  application role and must be subject to RLS.
--
--  ---------------------------------------------------------------------------
--  LEAK 2 — four tables had no row-level security
--  ---------------------------------------------------------------------------
--  organisations, web_sessions, refresh_tokens and login_attempts had neither
--  ENABLE nor FORCE ROW LEVEL SECURITY, and `loler_app` held
--  SELECT/INSERT/UPDATE/DELETE on three of them.
--
--  That is not a leak on this local cluster, where only the four loler_* roles
--  hold grants. It becomes one on Supabase: tables created by `postgres` in
--  the `public` schema are, by Supabase's convention, granted to `anon` and
--  `authenticated` by default. With RLS off, `anon` — anyone holding the
--  publishable key that Supabase puts in the browser — could read
--  `organisations` (every tenant's name and settings) and `web_sessions`
--  (every session row).
--
--  Even without Supabase, `loler_app` reading `organisations` unscoped is
--  wrong: that table holds every tenant, and the isolation model says the app
--  role must see only its own.
-- ===========================================================================


-- ---------------------------------------------------------------------------
-- 1. Views must run as the caller, not as their owner.
-- ---------------------------------------------------------------------------
ALTER VIEW inspection_certificate_state SET (security_invoker = true);
ALTER VIEW asset_public_visibility      SET (security_invoker = true);


-- ---------------------------------------------------------------------------
-- 2. organisations — one row per tenant, and a tenant must see only itself.
-- ---------------------------------------------------------------------------
ALTER TABLE organisations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organisations FORCE  ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_isolation ON organisations;
CREATE POLICY org_isolation ON organisations USING (
    id = current_org()
);

-- `loler_auth` resolves a login before any tenant is known. It needs the user
-- row, not the organisation. Drop the grant it had so a pre-auth connection
-- cannot read tenant settings either.
REVOKE ALL ON organisations FROM loler_auth;


-- ---------------------------------------------------------------------------
-- 3. web_sessions — the session table.
-- ---------------------------------------------------------------------------
-- Belt and braces: `loler_app` does not read this table (sessions are resolved
-- by `loler_auth`), so remove that grant too. A session row carries a token
-- hash and a user id; the application role has no reason to see other people's.
ALTER TABLE web_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE web_sessions FORCE  ROW LEVEL SECURITY;

DROP POLICY IF EXISTS org_isolation ON web_sessions;
CREATE POLICY org_isolation ON web_sessions USING (
    organisation_id = current_org() AND is_staff()
);

REVOKE ALL ON web_sessions FROM loler_app;

-- `loler_auth` must still be able to create a session at login, resolve it on
-- every request, and revoke it on logout. These are the three statements the
-- app issues, and they all run before a tenant context exists — so this policy
-- is permissive by necessity and the protection is that `loler_auth` is
-- NOLOGIN, has no table privileges other than users/web_sessions/login_attempts,
-- and is only ever entered through withAuthRole().
DROP POLICY IF EXISTS auth_sessions ON web_sessions;
CREATE POLICY auth_sessions ON web_sessions
    FOR ALL
    TO loler_auth
    USING (true)
    WITH CHECK (true);


-- ---------------------------------------------------------------------------
-- 4. refresh_tokens — not used by the web app at all (it uses web_sessions).
-- ---------------------------------------------------------------------------
-- Rather than invent a policy for a table nothing reads, remove the access.
-- A table the application role cannot touch cannot leak. If magic-link login
-- is added later it will get its own policy alongside the code that uses it.
ALTER TABLE refresh_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE refresh_tokens FORCE  ROW LEVEL SECURITY;

REVOKE ALL ON refresh_tokens FROM loler_app;
REVOKE ALL ON refresh_tokens FROM loler_auth;
-- No policy: deny by default. `loler_connector` has no privilege here either,
-- and the table is owned by postgres, so only an owner or superuser can read it.


-- ---------------------------------------------------------------------------
-- 5. login_attempts — pre-auth, by definition.
-- ---------------------------------------------------------------------------
-- The rate limiter counts failures for an email address before the user is
-- known, so this table is necessarily readable without a tenant context. It
-- holds an email, an IP and an outcome — no tenant data.
--
-- NOTE: this table was created by hand in the development database and had no
-- migration behind it, so a fresh deployment (Supabase) would have failed at
-- the first login with "relation login_attempts does not exist". Created here
-- with IF NOT EXISTS so the migration is correct on both an existing and a new
-- database.
CREATE TABLE IF NOT EXISTS login_attempts (
    id          bigserial PRIMARY KEY,
    email_norm  text        NOT NULL,
    ip          text,
    outcome     text        NOT NULL CHECK (outcome IN ('ok','failed')),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_email_idx
    ON login_attempts (email_norm, created_at DESC);

ALTER TABLE login_attempts ENABLE ROW LEVEL SECURITY;
ALTER TABLE login_attempts FORCE  ROW LEVEL SECURITY;

DROP POLICY IF EXISTS auth_login_attempts ON login_attempts;
CREATE POLICY auth_login_attempts ON login_attempts
    FOR ALL
    TO loler_auth
    USING (true)
    WITH CHECK (true);

GRANT SELECT, INSERT ON login_attempts TO loler_auth;
GRANT USAGE, SELECT ON SEQUENCE login_attempts_id_seq TO loler_auth;

REVOKE ALL ON login_attempts FROM PUBLIC;
REVOKE ALL ON login_attempts FROM loler_app;


-- ---------------------------------------------------------------------------
-- 6. What the migration should have proven, asserted in the database.
-- ---------------------------------------------------------------------------
-- A DO block that raises if the fix did not take. A migration that quietly does
-- nothing is worse than one that fails.
DO $$
DECLARE
    n integer;
BEGIN
    -- the two views must now run as the caller
    SELECT count(*) INTO n
      FROM pg_class c
      JOIN pg_namespace s ON s.oid = c.relnamespace
     WHERE s.nspname = 'public'
       AND c.relkind = 'v'
       AND c.relname IN ('inspection_certificate_state','asset_public_visibility')
       AND NOT EXISTS (
             SELECT 1 FROM pg_options_to_table(c.reloptions)
              WHERE option_name = 'security_invoker' AND option_value = 'true');
    IF n > 0 THEN
        RAISE EXCEPTION 'migration 006: % view(s) still do not have security_invoker set', n;
    END IF;

    -- every table in public except login_attempts must have RLS on AND forced.
    -- login_attempts is exempt only because no policy can scope it to a tenant;
    -- it has RLS on as well, but it is listed separately for clarity.
    SELECT count(*) INTO n
      FROM pg_class c
      JOIN pg_namespace s ON s.oid = c.relnamespace
     WHERE s.nspname = 'public'
       AND c.relkind = 'r'
       AND (NOT c.relrowsecurity OR NOT c.relforcerowsecurity);
    IF n > 0 THEN
        RAISE EXCEPTION 'migration 006: % table(s) in public still have RLS off or unforced', n;
    END IF;

    RAISE NOTICE 'migration 006 applied: views security_invoker, all public tables RLS-forced';
END $$;
