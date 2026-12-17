-- ===========================================================================
--  008 — grant loler_auth the SELECT on `users` its login lookup needs.
--
--  What went wrong
--  ---------------
--  Migration 003 created the `users_auth_lookup` policy — a permissive SELECT
--  policy scoped `TO loler_auth`, so that "find the user by email before we
--  know who they are" works without a tenant context. It then granted
--  `SELECT, INSERT, UPDATE ON web_sessions TO loler_auth`, and nothing else.
--
--  A row-level security policy is not a privilege. The policy says *which
--  rows* a role may see; a GRANT says *whether it may touch the table at all*.
--  Both are required, and only one of them was written. So on a database built
--  from these migration files:
--
--      ERROR:  permission denied for table users      (SQLSTATE 42501)
--
--  which is not a "zero rows" answer — it is an error, thrown by
--  authenticate() on the very first login attempt. Every sign-in fails, for
--  every account, with a 500 rather than "Email or password is incorrect".
--
--  Why this survived until deployment
--  ----------------------------------
--  The development database had the grant — applied by hand, at some point,
--  from a psql session. It was never written into a migration. So the local
--  instance worked, `verify-deploy.sh` passed 20/20, the isolation proofs
--  passed, and a database rebuilt from the committed files could not log
--  anyone in. Comparing the two privileges tables side by side is what exposed
--  it: every other table matched exactly, and `users` differed by one entry,
--  `loler_auth` missing from the SELECT column.
--
--  The lesson, recorded because it will not be the last of its kind: a
--  configuration applied by hand has no history and no audit. If it is not in
--  a migration it does not exist on the next database.
--
--  Why this is not a leak
--  ----------------------
--  Unchanged from 003: `loler_auth` is NOLOGIN, can only be entered by
--  `SET LOCAL ROLE loler_auth` from `loler_connector`, and holds SELECT on
--  exactly three tables — `users` (this migration), `web_sessions` and
--  `login_attempts`. Asking it for `assets`, `customers` or `organisations`
--  raises "permission denied for table", which is the deny-by-default
--  behaviour, not zero rows. `loler_app` is unaffected: the policy is
--  `TO loler_auth`, so every authenticated request still runs under
--  `users_isolation` and still sees one organisation only.
--
--  Idempotent. Safe to run more than once.
-- ===========================================================================

GRANT SELECT ON users TO loler_auth;

-- ---------------------------------------------------------------------------
-- Assert it took. A migration that quietly does nothing is how 003's omission
-- went unnoticed, so this one fails loudly instead.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    has_grant boolean;
    has_policy boolean;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loler_auth') THEN
        RAISE EXCEPTION 'migration 008: role loler_auth does not exist — run db/roles.sql first';
    END IF;

    SELECT has_table_privilege('loler_auth', 'users', 'SELECT') INTO has_grant;
    IF NOT has_grant THEN
        RAISE EXCEPTION 'migration 008: loler_auth still cannot SELECT from users — every sign-in will fail with a 500';
    END IF;

    -- The grant without the policy returns zero rows instead of an error, and
    -- "Email or password is incorrect" for every account is just as broken,
    -- only quieter. Assert both halves.
    SELECT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'users'
           AND policyname = 'users_auth_lookup'
    ) INTO has_policy;
    IF NOT has_policy THEN
        RAISE EXCEPTION 'migration 008: policy users_auth_lookup is missing — loler_auth would see zero users even with the grant. Run migration 003.';
    END IF;

    -- And the narrowing must still hold: the grant to loler_auth must not have
    -- been accompanied by one on any tenant data table.
    IF has_table_privilege('loler_auth', 'assets', 'SELECT')
       OR has_table_privilege('loler_auth', 'customers', 'SELECT') THEN
        RAISE EXCEPTION 'migration 008: loler_auth can read a tenant table. That role must hold SELECT on users, web_sessions and login_attempts only.';
    END IF;

    RAISE NOTICE 'migration 008: loler_auth can now perform the pre-auth user lookup (grant + policy present, tenant tables still denied)';
END $$;
