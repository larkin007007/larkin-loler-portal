-- ===========================================================================
--  004 — the public status path.
--
--  Spec Ch.13: "The public endpoint is a separate code path. Not the customer
--  asset view with fields hidden. Write one query that selects only the seven
--  public fields, by token, and cannot return anything else. If it shares a
--  serializer with the authenticated view, a future field addition will leak
--  it."
--
--  So this migration does not add a policy to `assets`. It adds a fourth role,
--  `loler_public`, which:
--
--    * holds NO privilege on any table — not `assets`, not `customers`, not
--      anything. Asking directly raises "permission denied", not empty rows.
--    * holds EXECUTE on exactly two functions, each of which returns a fixed,
--      enumerated column list.
--
--  The query lives inside a SECURITY DEFINER function owned by `postgres`.
--  That is deliberate and it is the one place superuser privilege is used:
--  RLS is FORCEd on `assets` and `customers`, and FORCE means even the table
--  owner is filtered — a function owned by a normal role would return zero
--  rows. Superuser bypasses RLS, so the function can read the one row it was
--  asked for by token, and returns to the caller nothing but the seven
--  columns in its RETURNS TABLE signature. The privilege never leaves the
--  function body.
--
--  Why that is safe rather than a hole:
--    * the only input is a token, bound as a parameter — no dynamic SQL, so
--      there is nothing to inject into
--    * search_path is pinned, so nothing can be shadowed
--    * the return type is a fixed tuple; a future column added to `assets`
--      cannot appear here without editing this signature
--    * EXECUTE is revoked from PUBLIC and granted only to `loler_public`,
--      which itself can only be assumed via SET ROLE from `loler_connector`
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. The role
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'loler_public') THEN
    CREATE ROLE loler_public NOLOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
END $$;

-- NOSUPERUSER / NOBYPASSRLS are set at CREATE ROLE above and not altered here:
-- only a true superuser may change those attributes, and a hosted database
-- (Supabase) does not have one, so `ALTER ROLE loler_public NOSUPERUSER` would
-- fail with "permission denied to alter role" and this migration would not run.
-- The assertion at the end of this file checks the attributes instead.
-- Supabase's `postgres` is an admin role, not a true superuser, and on
-- Postgres 16+ CREATEROLE no longer implies ADMIN OPTION on the roles it just
-- created. Without this setting the GRANT below fails with
-- "permission denied to grant role". Harmless on a superuser cluster.
SET createrole_self_grant = 'set,inherit';

-- As in roles.sql: if the roles already exist and were created by a different
-- role, this executing role has no ADMIN option on them and both the ALTER and
-- the GRANT below fail with a bare "permission denied". Assert the precondition
-- first so the error says what to do.
DO $$
DECLARE
    missing text;
BEGIN
  SELECT string_agg(r.rolname, ', ' ORDER BY r.rolname)
    INTO missing
    FROM pg_roles r
   WHERE r.rolname IN ('loler_public', 'loler_connector')
     AND NOT pg_has_role(current_user, r.oid, 'MEMBER')
     AND NOT pg_has_role(current_user, r.oid, 'USAGE');
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION
      'migration 004: the executing role "%" has no ADMIN option on: %. These roles already exist and were created by a different role. Fix:  GRANT loler_public, loler_connector TO %;  (or drop them and re-run).',
      current_user, missing, current_user;
  END IF;
END $$;

ALTER ROLE loler_public NOLOGIN;

GRANT loler_public TO loler_connector;
GRANT USAGE ON SCHEMA public TO loler_public;

-- ---------------------------------------------------------------------------
-- 2. The status read — the seven public fields, and nothing else
--
--    Spec Ch.8 ranks the page's information hierarchy:
--      1  status banner
--      2  asset identification  (description, tag, SWL/capacity)
--      3  dates                 (last examination, next due)
--      4  owner
--    Those four ranks are exactly these seven columns:
--
--      status, description, asset_tag, swl_kg,
--      last_examined_at, next_due_at, owner_name
--
--    Deliberately absent, per the "what must never appear" list:
--      serial_number, site_id, site address, customer contact details,
--      out_of_service_at timestamp, retention_class, examiner, defects,
--      any document, any count, any id the caller could enumerate with.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public_asset_status(p_token text)
RETURNS TABLE (
    status           text,
    description      text,
    asset_tag        text,
    swl_kg           integer,
    last_examined_at date,
    next_due_at      date,
    owner_name       text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT a.status,
           a.description,
           a.asset_tag,
           a.swl_kg,
           a.last_examined_at,
           a.next_due_at,
           coalesce(nullif(c.trading_name, ''), c.name) AS owner_name
      FROM assets a
      JOIN customers     c ON c.id = a.customer_id
      JOIN organisations o ON o.id = a.organisation_id
     WHERE a.public_token = p_token
       AND a.deleted_at IS NULL
       -- The visibility decision is admin-only and lives on the customer, with
       -- the organisation default as fallback. Resolved here, at read time, so
       -- an administrator disabling it takes effect on the very next scan.
       AND coalesce(c.public_visibility_override, o.public_visibility_default) = 'opt_in'
$$;

COMMENT ON FUNCTION public_asset_status(text) IS
  'The entire anonymous read surface. Seven columns, one row, by token. '
  'Returns zero rows for an unknown token, a deleted asset, or a customer '
  'whose public visibility is off — the caller cannot tell those apart, '
  'which is the point.';

REVOKE ALL ON FUNCTION public_asset_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_asset_status(text) TO loler_public;

-- ---------------------------------------------------------------------------
-- 3. "Request full record" — a form, not a download
--
--    Spec Ch.8 rank 5: "A form, not a download. Name and email, routed to the
--    owner or to Larkin." Anonymous has no INSERT privilege anywhere, so this
--    is a function too: it resolves the organisation from the token itself,
--    so the caller cannot choose whose queue the request lands in.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public_request_record(
    p_token text,
    p_name  text,
    p_email text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_org_id   uuid;
    v_org_slug text;
    v_asset_id uuid;
BEGIN
    -- Bound params only. Length-clamped so a large body cannot be used to
    -- write megabytes into the table through an anonymous endpoint.
    IF p_email IS NULL OR length(trim(p_email)) < 5 OR p_email NOT LIKE '%@%' THEN
        RETURN false;
    END IF;
    IF p_name IS NULL OR length(trim(p_name)) < 2 THEN
        RETURN false;
    END IF;

    SELECT a.organisation_id, o.slug, a.id
      INTO v_org_id, v_org_slug, v_asset_id
      FROM assets a
      JOIN customers     c ON c.id = a.customer_id
      JOIN organisations o ON o.id = a.organisation_id
     WHERE a.public_token = p_token
       AND a.deleted_at IS NULL
       AND coalesce(c.public_visibility_override, o.public_visibility_default) = 'opt_in';

    IF v_org_id IS NULL THEN
        RETURN false;   -- unknown, deleted, or not public: still one answer
    END IF;

    INSERT INTO access_requests (
        organisation_id, organisation_slug, kind, email, name, note
    ) VALUES (
        v_org_id,
        v_org_slug,
        'public_record_request',
        left(trim(p_email), 200),
        left(trim(p_name), 200),
        'Requested from the public QR page for asset ' || v_asset_id::text
    );

    RETURN true;
END $$;

REVOKE ALL ON FUNCTION public_request_record(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_request_record(text, text, text) TO loler_public;

-- ---------------------------------------------------------------------------
-- 4. Close a real leak on `access_requests`
--
--    The table had no row-level security, and `loler_app` holds full DML on
--    it, so any tenant could read every other tenant's requests. Now that the
--    public form writes to it, that matters more than before. Key it on the
--    organisation like everything else.
-- ---------------------------------------------------------------------------
ALTER TABLE access_requests ADD COLUMN IF NOT EXISTS organisation_id uuid;

UPDATE access_requests ar
   SET organisation_id = o.id
  FROM organisations o
 WHERE ar.organisation_id IS NULL
   AND ar.organisation_slug = o.slug;

ALTER TABLE access_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE access_requests FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS access_requests_isolation ON access_requests;
CREATE POLICY access_requests_isolation ON access_requests
  USING (organisation_id = current_org())
  WITH CHECK (organisation_id = current_org());

-- The anonymous path writes only through the SECURITY DEFINER function above,
-- which runs as its owner, so `loler_app` still needs no INSERT here — but an
-- administrator has to be able to work the queue.
GRANT SELECT, INSERT, UPDATE ON access_requests TO loler_app;
REVOKE DELETE ON access_requests FROM loler_app;

-- ---------------------------------------------------------------------------
-- 5. Offline sync: the server side of a photo upload.
--
--    Photos are bytes, and Ch.14 rule 1 says bytes never live in the database.
--    They are written to a local directory in this sandbox (a bucket in
--    production) with the metadata in `documents`.
--
--    `upload_sessions` makes a large upload resumable: the client asks how
--    many bytes the server already has for its local photo uuid and continues
--    from there rather than from zero. Keyed on the client's own uuid, so a
--    retry lands on the same session and can never produce a second document.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS upload_sessions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    client_photo_id text NOT NULL,
    inspection_id   uuid NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
    storage_key     text NOT NULL,
    bytes_received  bigint NOT NULL DEFAULT 0,
    declared_bytes  bigint,
    sha256          text,
    mime_type       text,
    filename        text,
    completed_at    timestamptz,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS upload_sessions_client_photo_idx
    ON upload_sessions (organisation_id, client_photo_id);

ALTER TABLE upload_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE upload_sessions FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS upload_sessions_isolation ON upload_sessions;
CREATE POLICY upload_sessions_isolation ON upload_sessions
  USING (organisation_id = current_org())
  WITH CHECK (organisation_id = current_org());

GRANT SELECT, INSERT, UPDATE ON upload_sessions TO loler_app;

-- ---------------------------------------------------------------------------
-- 6. Sync observability
--
--    Ch.16: "Log sync attempts and failures server-side. You will need to
--    diagnose 'it didn't upload' remotely, for a user standing in a plant
--    room." One row per attempt, written by the app.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sync_events (
    id              bigserial PRIMARY KEY,
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    user_id         uuid,
    client_uuid     text,
    kind            text NOT NULL,           -- inspection | photo | reconcile
    outcome         text NOT NULL,           -- ok | duplicate | failed
    detail          text,
    created_at      timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS sync_events_org_idx ON sync_events (organisation_id, created_at DESC);

ALTER TABLE sync_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE sync_events FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS sync_events_isolation ON sync_events;
CREATE POLICY sync_events_isolation ON sync_events
  USING (organisation_id = current_org())
  WITH CHECK (organisation_id = current_org());

GRANT SELECT, INSERT ON sync_events TO loler_app;

-- ---------------------------------------------------------------------------
-- 8. Assert what this migration claims.
--
--    The security attributes of the roles are set at CREATE ROLE, because only
--    a true superuser may change them afterwards. That means a role created by
--    some earlier, different path could in principle carry BYPASSRLS and the
--    whole design would be decorative. Checked here rather than assumed.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    bad integer;
BEGIN
    SELECT count(*) INTO bad
      FROM pg_roles
     WHERE rolname IN ('loler_public','loler_app','loler_auth','loler_connector')
       AND (rolsuper OR rolbypassrls OR rolcanlogin AND rolname <> 'loler_connector');
    IF bad > 0 THEN
        RAISE EXCEPTION
          'migration 004: % role(s) have an unexpected security attribute — check rolsuper/rolbypassrls/rolcanlogin', bad;
    END IF;

    SELECT count(*) INTO bad
      FROM pg_roles
     WHERE rolname = 'loler_public'
       AND NOT EXISTS (
         SELECT 1 FROM pg_auth_members m
           JOIN pg_roles granted ON granted.oid = m.roleid
           JOIN pg_roles member  ON member.oid  = m.member
          WHERE granted.rolname = 'loler_public' AND member.rolname = 'loler_connector');
    IF bad > 0 THEN
        RAISE EXCEPTION 'migration 004: loler_connector is not a member of loler_public';
    END IF;

    RAISE NOTICE 'migration 004 applied: loler_public exists, non-bypassing, reachable only from loler_connector';
END $$;

-- ---------------------------------------------------------------------------
-- 9. Assert the public functions can actually see through FORCE RLS.
--
--    public_asset_status() is SECURITY DEFINER, so it runs as its OWNER — the
--    role that ran this migration (Supabase's `postgres`). Every table is RLS
--    FORCEd, and FORCE applies to the table owner too, so the function can only
--    read a row if its owner is a superuser or holds BYPASSRLS.
--
--    Measured: a non-superuser role WITH BYPASSRLS sees the row; the same role
--    without it sees zero; a role that owns the table sees zero as well. If the
--    function's owner could not see through RLS the symptom would be silent —
--    every token would return zero rows and the public QR page would say
--    "not found" for real assets. Fail loudly at migration time instead.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    fn_owner text;
    can_see  boolean;
BEGIN
    SELECT pg_get_userbyid(p.proowner)
      INTO fn_owner
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = 'public_asset_status';

    IF fn_owner IS NULL THEN
        RAISE EXCEPTION 'migration 004: public_asset_status() not found';
    END IF;

    SELECT (r.rolsuper OR r.rolbypassrls)
      INTO can_see
      FROM pg_roles r
     WHERE r.rolname = fn_owner;

    IF NOT coalesce(can_see, false) THEN
        RAISE EXCEPTION
          'migration 004: public_asset_status() is owned by "%", which is neither superuser nor has BYPASSRLS. Every table is RLS FORCEd, so this SECURITY DEFINER function would return zero rows for every token and the public QR page would report "not found" for real assets. Fix: ALTER FUNCTION public_asset_status(text) OWNER TO postgres; and the same for public_request_record(text).',
          fn_owner;
    END IF;

    RAISE NOTICE 'migration 004: public functions owned by "%" (superuser or BYPASSRLS) — they see through FORCE RLS', fn_owner;
END $$;
