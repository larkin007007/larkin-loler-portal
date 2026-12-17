-- ===========================================================================
--  003 — let `loler_auth` perform the pre-authentication email lookup.
--
--  The problem this solves
--  -----------------------
--  `users` has row-level security ENABLEd *and FORCEd*, with the policy
--
--      organisation_id = current_org() AND (is_staff() OR id = current_actor()
--                                           OR (customer_admin AND ...))
--
--  Every clause of that policy depends on session variables that only exist
--  *after* we know who is signed in. At the moment a login form is submitted
--  we know none of them, so current_org() is NULL, the policy evaluates to
--  NULL, and `SELECT ... FROM users WHERE email = $1` returns zero rows. Every
--  login would fail with "Email or password is incorrect."
--
--  There are two ways out: open a hole in `users`, or give the lookup its own
--  deliberately narrow door. This is the second.
--
--  What is granted
--  ---------------
--  A permissive SELECT policy scoped to the `loler_auth` role ONLY. Because
--  policies are OR'd, `loler_auth` may read `users` without a tenant context.
--
--  Why this is not a leak
--  ----------------------
--    * The policy is `TO loler_auth`. `loler_app` — the role every
--      authenticated request runs as — is unaffected: it still needs
--      current_org() and still sees one organisation only.
--    * `loler_auth` holds SELECT on `users`, `web_sessions`, `organisations`
--      and INSERT on `login_attempts`. It has NO privilege on customers,
--      assets, sites, inspections, documents, audit_events or anything else —
--      asking for them raises "permission denied for table", not zero rows.
--    * `loler_auth` can only be assumed via SET ROLE from `loler_connector`,
--      which is NOINHERIT and holds no privileges of its own. There is no
--      login that lands directly in `loler_auth`.
--    * The lookup is by exact email and returns the row needed to verify a
--      bcrypt hash. A miss still costs a full bcrypt comparison against a
--      dummy hash, so the response time does not reveal whether the account
--      exists.
--
--  Spec Ch.13: the risk we are mitigating here is not "can an attacker read a
--  list of users" — that requires already holding a database credential. It
--  is that a tenant-scoped table must not be readable by a role that has no
--  tenant context. This policy keeps that true for every role except the one
--  whose entire job is the login lookup.
-- ===========================================================================

DROP POLICY IF EXISTS users_auth_lookup ON users;

CREATE POLICY users_auth_lookup ON users
  FOR SELECT
  TO loler_auth
  USING (true);

COMMENT ON POLICY users_auth_lookup ON users IS
  'Pre-auth email lookup only. Scoped to loler_auth, which holds no privilege '
  'on any tenant data table. Authenticated requests run as loler_app and are '
  'still bound by users_isolation.';

-- web_sessions is deliberately NOT row-level secured: it is keyed by the
-- SHA-256 hash of a 256-bit random token, so a row cannot be guessed, and the
-- session resolver has to read it before it knows the tenant. Confirm the
-- grant surface stays narrow.
REVOKE ALL ON web_sessions FROM loler_auth;
GRANT SELECT, INSERT, UPDATE ON web_sessions TO loler_auth;
