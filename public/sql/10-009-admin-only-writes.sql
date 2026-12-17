-- ===========================================================================
--  009 — close a privilege-escalation hole: an examiner could promote
--        themselves to platform_admin.
--
--  What went wrong
--  ---------------
--  `users_isolation` is a single FOR ALL policy whose USING clause is
--
--      organisation_id = current_org()
--      AND (is_staff() OR id = current_actor() OR (customer_admin ...))
--
--  and `is_staff()` is true for 'platform_admin', 'admin' **and 'examiner'**.
--  A FOR ALL policy applies to INSERT and UPDATE as well as SELECT, so any
--  member of staff — including an examiner, whose whole job is to capture
--  examinations — could run
--
--      UPDATE users SET role = 'platform_admin' WHERE id = <themselves>;
--
--  and be a platform administrator. Measured on a database built from these
--  files, as `loler_app` with app.role = 'examiner':
--
--      UPDATE users SET role='platform_admin' WHERE email_norm='robert...';
--      UPDATE 1        -- accepted
--
--  The same policy also allowed INSERT of a brand-new platform_admin.
--
--  The pattern is the same one that bit us in migration 008: a policy decides
--  *which rows*, and a policy written FOR ALL decides that for every command
--  at once. "Who may see this row" and "who may rewrite this row" are not the
--  same question, and answering them with one clause answered the second one
--  too generously.
--
--  Spec Ch.13 — "Hiding a button is not authorisation." The application has no
--  user-management screen yet, so there was no button to hide; the hole was in
--  the database the whole time and only shows up when the feature is built.
--
--  What this migration does
--  ------------------------
--    1. Splits `users` into SELECT / INSERT / UPDATE / DELETE policies.
--       Reads keep the old reach; writes are administrator-only.
--    2. Adds a BEFORE INSERT OR UPDATE trigger that refuses a change to role,
--       status, email or tenancy from anyone below admin — so a future policy
--       edit cannot re-open the hole by accident. A password change is allowed
--       for one's own row only, because an invited user has to be able to set
--       the password they were sent.
--    3. Only a platform_admin may create or promote another platform_admin.
--    4. Makes `assets`, `customers`, `sites` writes administrator-only too.
--       Spec Ch.13: an examiner "creates and signs inspections, uploads
--       photos, sees all documents" — they do not add kit to the register.
--    5. Lets a signed-in user stamp their own `last_login_at`.
--
--  The trigger only enforces when `current_user = 'loler_app'`. A migration,
--  the SQL Editor and psql all run as `postgres`, and the seed must be able to
--  create the first platform_admin — an empty-role session is not a tenant
--  session and is not governed by tenant policy.
--
--  Idempotent. Safe to run more than once.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. users — split the FOR ALL policy by command
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS users_isolation ON users;

-- Read: unchanged in reach from the old policy.
DROP POLICY IF EXISTS users_select_tenant ON users;
CREATE POLICY users_select_tenant ON users
  FOR SELECT
  USING (
    organisation_id = current_org()
    AND (
      is_staff()
      OR id = current_actor()
      OR (current_role_name() = 'customer_admin' AND customer_id = current_customer())
    )
  );

-- Create: administrators create staff; a customer_admin may create users for
-- their own customer only, and only at customer level (the trigger below
-- refuses a staff role from them).
DROP POLICY IF EXISTS users_insert_admin ON users;
CREATE POLICY users_insert_admin ON users
  FOR INSERT
  WITH CHECK (
    organisation_id = current_org()
    AND (
      current_role_name() IN ('platform_admin', 'admin')
      OR (current_role_name() = 'customer_admin' AND customer_id = current_customer())
    )
  );

-- Update: administrators any row in their organisation; everyone else their
-- own row only (which is what stamping last_login_at needs).
DROP POLICY IF EXISTS users_update_admin ON users;
CREATE POLICY users_update_admin ON users
  FOR UPDATE
  USING (
    organisation_id = current_org()
    AND (
      current_role_name() IN ('platform_admin', 'admin')
      OR id = current_actor()
      OR (current_role_name() = 'customer_admin' AND customer_id = current_customer())
    )
  )
  WITH CHECK (
    organisation_id = current_org()
    AND (
      current_role_name() IN ('platform_admin', 'admin')
      OR id = current_actor()
      OR (current_role_name() = 'customer_admin' AND customer_id = current_customer())
    )
  );

-- Delete: platform owner only. Deleting a user is not how someone leaves —
-- `status = 'suspended'` is, because the audit trail points at the row.
DROP POLICY IF EXISTS users_delete_owner ON users;
CREATE POLICY users_delete_owner ON users
  FOR DELETE
  USING (organisation_id = current_org() AND current_role_name() = 'platform_admin');

-- ---------------------------------------------------------------------------
-- 2. The trigger that makes the hole hard to re-open
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION guard_user_privileged_columns() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    actor text := current_role_name();
BEGIN
    -- Only the application role is governed here. postgres (migrations, the
    -- SQL Editor, psql, the seed) has BYPASSRLS and an empty app.role.
    IF current_user <> 'loler_app' THEN
        RETURN NEW;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.role = 'platform_admin' AND actor <> 'platform_admin' THEN
            RAISE EXCEPTION
              'users_platform_admin_only: only a platform administrator may create a platform administrator'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF actor NOT IN ('platform_admin', 'admin')
           AND NEW.role NOT IN ('customer_admin', 'customer_viewer') THEN
            RAISE EXCEPTION
              'users_admin_only: only an administrator may create a member of staff'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE. Role, status, identity and tenancy are administrator-only.
    IF actor NOT IN ('platform_admin', 'admin') THEN
        IF NEW.role            IS DISTINCT FROM OLD.role
           OR NEW.status        IS DISTINCT FROM OLD.status
           OR NEW.email         IS DISTINCT FROM OLD.email
           OR NEW.email_norm    IS DISTINCT FROM OLD.email_norm
           OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
           OR NEW.customer_id   IS DISTINCT FROM OLD.customer_id
           OR NEW.mfa_enabled   IS DISTINCT FROM OLD.mfa_enabled
        THEN
            RAISE EXCEPTION
              'users_admin_only: only an administrator may change a user''s role, status, email or tenancy'
              USING ERRCODE = 'insufficient_privilege';
        END IF;

        -- Changing a password — one's own, and nobody else's. Without this an
        -- invited user could never set the password they were sent.
        IF (NEW.password_hash IS DISTINCT FROM OLD.password_hash
            OR NEW.must_change IS DISTINCT FROM OLD.must_change)
           AND NEW.id IS DISTINCT FROM current_actor()
        THEN
            RAISE EXCEPTION
              'users_self_service_only: a user may change their own password, not someone else''s'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    -- An administrator is still not the platform owner.
    IF NEW.role = 'platform_admin' AND OLD.role IS DISTINCT FROM 'platform_admin'
       AND actor <> 'platform_admin' THEN
        RAISE EXCEPTION
          'users_platform_admin_only: only a platform administrator may promote someone to platform administrator'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS users_guard_privileged_columns ON users;
CREATE TRIGGER users_guard_privileged_columns
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION guard_user_privileged_columns();

-- ---------------------------------------------------------------------------
-- 3. assets / customers / sites — writes administrator-only
--
--    Reads keep exactly the reach they had. Only the write commands narrow.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS org_isolation ON assets;

DROP POLICY IF EXISTS assets_select_tenant ON assets;
CREATE POLICY assets_select_tenant ON assets
  FOR SELECT
  USING (
    organisation_id = current_org()
    AND (is_staff() OR customer_id = current_customer())
  );
DROP POLICY IF EXISTS assets_write_admin ON assets;
CREATE POLICY assets_write_admin ON assets
  FOR INSERT
  WITH CHECK (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));
DROP POLICY IF EXISTS assets_update_admin ON assets;
CREATE POLICY assets_update_admin ON assets
  FOR UPDATE
  USING (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'))
  WITH CHECK (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));
DROP POLICY IF EXISTS assets_delete_admin ON assets;
CREATE POLICY assets_delete_admin ON assets
  FOR DELETE
  USING (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));

DROP POLICY IF EXISTS org_isolation ON customers;

DROP POLICY IF EXISTS customers_select_tenant ON customers;
CREATE POLICY customers_select_tenant ON customers
  FOR SELECT
  USING (
    organisation_id = current_org()
    AND (is_staff() OR id = current_customer())
  );
DROP POLICY IF EXISTS customers_write_admin ON customers;
CREATE POLICY customers_write_admin ON customers
  FOR INSERT
  WITH CHECK (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));
DROP POLICY IF EXISTS customers_update_admin ON customers;
CREATE POLICY customers_update_admin ON customers
  FOR UPDATE
  USING (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'))
  WITH CHECK (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));
DROP POLICY IF EXISTS customers_delete_admin ON customers;
CREATE POLICY customers_delete_admin ON customers
  FOR DELETE
  USING (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));

DROP POLICY IF EXISTS org_isolation ON sites;

DROP POLICY IF EXISTS sites_select_tenant ON sites;
CREATE POLICY sites_select_tenant ON sites
  FOR SELECT
  USING (
    organisation_id = current_org()
    AND (is_staff() OR customer_id = current_customer())
  );
DROP POLICY IF EXISTS sites_write_admin ON sites;
CREATE POLICY sites_write_admin ON sites
  FOR INSERT
  WITH CHECK (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));
DROP POLICY IF EXISTS sites_update_admin ON sites;
CREATE POLICY sites_update_admin ON sites
  FOR UPDATE
  USING (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'))
  WITH CHECK (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));
DROP POLICY IF EXISTS sites_delete_admin ON sites;
CREATE POLICY sites_delete_admin ON sites
  FOR DELETE
  USING (organisation_id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));

-- ---------------------------------------------------------------------------
-- 4. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    n_pol int;
    n_for_all int;
BEGIN
    -- No remaining FOR ALL policy on users: that shape is what leaked.
    SELECT count(*) INTO n_for_all
      FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'users' AND cmd = 'ALL';
    IF n_for_all > 0 THEN
        RAISE EXCEPTION 'migration 009: users still has a FOR ALL policy — an examiner can still promote themselves';
    END IF;

    SELECT count(*) INTO n_pol
      FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'users'
       AND policyname IN ('users_select_tenant','users_insert_admin',
                          'users_update_admin','users_delete_owner');
    IF n_pol <> 4 THEN
        RAISE EXCEPTION 'migration 009: expected 4 users policies, found %', n_pol;
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgname = 'users_guard_privileged_columns'
                      AND tgrelid = 'public.users'::regclass) THEN
        RAISE EXCEPTION 'migration 009: users_guard_privileged_columns trigger is missing';
    END IF;

    RAISE NOTICE 'migration 009: user writes are administrator-only; an examiner can no longer promote themselves';
END $$;
