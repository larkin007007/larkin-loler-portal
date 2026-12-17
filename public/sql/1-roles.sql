-- ===========================================================================
--  Role topology for the LOLER portal.
--
--  Why three roles and not two.
--
--  The application never connects as a superuser and never connects as a role
--  that can bypass RLS. It connects as `loler_connector`, which:
--
--    * has LOGIN, so it can open a connection
--    * has NOINHERIT, so it inherits nothing from the roles it belongs to
--    * owns no tables and holds no table privileges of its own
--    * is NOT superuser and does NOT have BYPASSRLS
--
--  A connection therefore starts with *zero* data access. Every request must
--  explicitly assume one of two roles:
--
--    loler_auth  pre-authentication only. Can read `users` and `web_sessions`
--                and write `login_attempts`. Cannot see a single customer,
--                asset or inspection. This exists so that "find the user by
--                email before we know who they are" is possible without
--                opening the tenant tables.
--
--    loler_app   the RLS-subject application role. Holds DML on the tenant
--                tables, but every table has row-level security FORCEd, so it
--                sees only rows for current_setting('app.organisation_id').
--                If that setting is missing, current_org() is NULL and the
--                policy yields zero rows — deny by default, not allow by
--                default.
--
--  Spec Ch.13: "one forgotten clause in one new endpoint is a cross-tenant
--  data leak, and you will not notice it." The deny-by-default policy is what
--  makes that mistake visible: it returns nothing rather than everything.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1a. Supabase compatibility — set this BEFORE the CREATE ROLE statements.
--
-- Supabase's `postgres` is an admin role, not a true superuser (their docs
-- confirm it, on every plan). Two things follow that break this file on a
-- hosted database, and both are fixed here.
--
-- (a) On Postgres 16+ a CREATEROLE role no longer automatically receives ADMIN
--     OPTION on the roles it creates, so the later GRANT fails with
--
--         ERROR: permission denied to grant role "loler_app"
--         DETAIL: Only roles with the ADMIN option on role "loler_app" may grant.
--
--     `createrole_self_grant` restores the pre-16 behaviour. It must be set
--     BEFORE CREATE ROLE — it applies at creation time, not at grant time —
--     and it must be a session-level SET, because there is no enclosing
--     transaction here (psql and the SQL Editor run each statement in its own
--     implicit transaction), so SET LOCAL would evaporate immediately.
--
-- (b) Only a true superuser may set the NOSUPERUSER / NOBYPASSRLS attributes,
--     so `ALTER ROLE ... NOSUPERUSER` raises "permission denied to alter role"
--     on Supabase. They are therefore set in the CREATE ROLE statements below
--     and never altered afterwards — CREATE ROLE accepts them from a
--     non-superuser. Migration 004 asserts the attributes actually took, so a
--     role that somehow carries BYPASSRLS is caught rather than assumed.
--
-- On a self-hosted cluster where the executing role IS a superuser, the SET is
-- accepted and has no effect — so this is harmless either way.
-- ---------------------------------------------------------------------------
SET createrole_self_grant = 'set,inherit';

-- Make sure both working roles exist and can be SET ROLE'd into.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loler_app') THEN
    CREATE ROLE loler_app NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loler_auth') THEN
    CREATE ROLE loler_auth NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loler_connector') THEN
    -- No password here. On a shared/managed server this role is reachable from
    -- the internet, so the credential must not live in a file that is in git.
    -- The password is set separately with db/roles-set-password.sql.
    CREATE ROLE loler_connector LOGIN NOINHERIT NOSUPERUSER NOBYPASSRLS
         NOCREATEDB NOCREATEROLE;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 1b. Membership. This works because of the SET createrole_self_grant at 1a —
-- the executing role now holds ADMIN OPTION on the three roles above.
--
-- Precondition, checked below rather than assumed: the role executing this file
-- must hold ADMIN OPTION on each of the three roles. On a fresh project it does,
-- because 1a created them. It does NOT if the roles already exist and were made
-- by some other role — an earlier run as a different user, or a restore. The
-- GRANT then fails with a bare
--     ERROR: permission denied to grant role "loler_app"
-- which does not say what to do about it, so the precondition is asserted first.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    missing text;
BEGIN
  SELECT string_agg(r.rolname, ', ' ORDER BY r.rolname)
    INTO missing
    FROM pg_roles r
   WHERE r.rolname IN ('loler_app', 'loler_auth', 'loler_connector')
     AND NOT pg_has_role(current_user, r.oid, 'MEMBER')
     AND NOT pg_has_role(current_user, r.oid, 'USAGE');

  -- MEMBER covers the ordinary case; USAGE covers a role that was granted
  -- WITHOUT INHERIT. Either is enough to run the GRANT below.
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION
      'roles.sql: the executing role "%" has no ADMIN option on: %. These roles already exist and were created by a different role. Fix, from a superuser or from the role that created them:  GRANT loler_app, loler_auth, loler_connector TO %;  (or drop the three roles and re-run this file).',
      current_user, missing, current_user;
  END IF;
END $$;

-- The connector is a member of both working roles but inherits neither.
GRANT loler_app  TO loler_connector;
GRANT loler_auth TO loler_connector;

-- Belt and braces: the working roles stay NOLOGIN and NOINHERIT.
-- NOINHERIT and NOLOGIN can be altered by a role with ADMIN on the target, so
-- these lines work on a hosted database too.
--
-- The connector is the ONE role that must be able to log in — it is the only
-- credential the application has, and a connection that cannot log in is not a
-- connection. So it gets LOGIN, not NOLOGIN. Getting this backwards is silent:
-- the SQL succeeds, the roles look right, and every attempt to connect fails
-- with a bare "password authentication failed".
ALTER ROLE loler_app      NOLOGIN;
ALTER ROLE loler_auth     NOLOGIN;
ALTER ROLE loler_connector LOGIN NOINHERIT;

-- Assert the login attributes, because getting them backwards is silent.
-- A connector left NOLOGIN is a role that exists, looks correct in every
-- listing, and cannot be connected to: the application fails with a bare
-- "password authentication failed" and there is nothing in the SQL to blame.
-- That exact mistake shipped in this file once. It is checked now.
DO $$
DECLARE
    wrong text;
BEGIN
    SELECT string_agg(r.rolname || ' (can_login=' || r.rolcanlogin::text || ')', ', ')
      INTO wrong
      FROM pg_roles r
     WHERE r.rolname IN ('loler_connector','loler_app','loler_auth')
       AND (
            (r.rolname =  'loler_connector' AND NOT r.rolcanlogin)
         OR (r.rolname <> 'loler_connector' AND     r.rolcanlogin)
       );
    IF wrong IS NOT NULL THEN
        RAISE EXCEPTION
          'roles.sql: wrong login attributes: %. loler_connector is the only role that may log in; the others are entered only with SET ROLE. Fix with:  ALTER ROLE loler_connector LOGIN;  ALTER ROLE loler_app NOLOGIN;  ALTER ROLE loler_auth NOLOGIN;',
          wrong;
    END IF;
    RAISE NOTICE 'roles.sql: login attributes correct — connector can log in, working roles cannot';
END $$;

-- NOTE: the NOSUPERUSER / NOBYPASSRLS attributes are deliberately NOT set here.
-- Only a true superuser may change those attributes, and a hosted database
-- does not have one — so `ALTER ROLE ... NOSUPERUSER` raises
-- "permission denied to alter role" on Supabase and this file would not run.
-- They are set at CREATE ROLE above instead, which is the only place a
-- non-superuser can set them. The migration that creates each role asserts
-- afterwards that the attribute really took, so a role that somehow ended up
-- with BYPASSRLS is caught rather than assumed.

-- ---------------------------------------------------------------------------
-- 2. The connector's password is NOT set here.
--
-- This file is pure SQL on purpose, so it can be pasted into a web SQL editor
-- (Supabase's SQL Editor, Neon's console) as well as run through psql. psql
-- meta-commands such as \if are not SQL and a web editor rejects them.
--
-- On a LOCAL cluster this does not matter: pg_hba is `trust` on localhost, so
-- the password in DATABASE_URL is ignored.
--
-- On a MANAGED host the connector is reachable over the public internet and
-- the password is the only thing protecting it. Set it with
-- db/roles-set-password.sql, which takes the value as a psql variable — a
-- password committed to git would be a published credential.
-- ---------------------------------------------------------------------------

-- SUPABASE: connect through the SHARED POOLER, not the direct host.
--
-- The direct host db.<ref>.supabase.co is IPv6-only (AAAA record, no A record)
-- on Free and Pro, and Vercel's serverless functions cannot reach IPv6. The
-- shared pooler aws-<n>.<region>.pooler.supabase.com is IPv4 and reachable from
-- both Vercel and an ordinary laptop.
--
-- Through the pooler the login name must be dot-qualified — the tenant is
-- resolved from the name, so a bare `loler_connector` gets
-- "Tenant or user not found":
--
--     postgresql://loler_connector.<project_ref>:<password>@
--       aws-0.<region>.pooler.supabase.com:6543/postgres?sslmode=require
--
-- Port 6543 is transaction mode (what a serverless function wants); 5432 on the
-- same host is session mode. The database must be /postgres — Supavisor does
-- not route to any other database on the free plan.
--
-- Supavisor accepts the dot-qualified form for an existing role, so no alias
-- role is needed: the single `loler_connector` above is correct as-is. If you
-- ever find a region where it is refused, the fallback is an explicit alias:
--   CREATE ROLE "loler_connector.<project_ref>" LOGIN NOINHERIT
--        NOSUPERUSER NOBYPASSRLS PASSWORD '...';
--   GRANT loler_app, loler_auth TO "loler_connector.<project_ref>";
-- and note that an alias role shares nothing with the original — it needs its
-- own password and its own GRANTs, and it is a second login path to audit.
--
-- In transaction mode the app must not use prepared statements, and its pool
-- must be small: see README-DEPLOY.md (DB_POOL_MAX=1 on Vercel).
