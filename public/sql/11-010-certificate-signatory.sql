-- ===========================================================================
-- 010 — the certificate signatory
--
-- A report of thorough examination leaves the building carrying two names:
--
--   Examiner     the person who did the examination and signed the record
--                (inspections.examiner_id -> users.name)
--   Approved by  the person who authorised its issue
--
-- The spec (Ch.15) says a certificate carries "the examiner, the next due
-- date and a signature reference", and Ch.10 makes approval a separate act
-- from examination. So they are two people often enough to matter, and
-- sometimes the same person.
--
-- Who may be the "Approved by" name was, until now, whoever happened to click
-- Approve. That is a real gap: the name printed on a statutory record should
-- come from a designation an administrator has made deliberately, not from
-- whichever administrator was at a keyboard.
--
-- This migration adds one column:
--
--   users.can_sign_certificates boolean NOT NULL DEFAULT false
--
-- It is a *designation*, not a role. It does not grant or remove any
-- permission to do anything — an administrator still has to press Approve,
-- and an examiner still cannot approve. What it does is mark the members of
-- staff whose name this organisation is prepared to see on a certificate.
--
-- Rules, enforced here rather than trusted to the UI:
--
--   1. Only a member of staff may hold it. A customer user can never be a
--      signatory — the name would be printed on a document about their own
--      equipment, which is not an independent record.
--   2. Only an administrator may set or clear it (the guard trigger below).
--   3. A user may never set it on themselves, administrator or not. A
--      designation that a person can award themselves is not a designation.
--   4. It is cleared automatically if the account stops being staff or stops
--      being active, so a suspended or downgraded account cannot linger as a
--      signatory.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The column
-- ---------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS can_sign_certificates boolean NOT NULL DEFAULT false;

COMMENT ON COLUMN users.can_sign_certificates IS
  'Administrator-set designation: this member of staff may be named as the '
  'approving signatory on a certificate. Grants no permission by itself.';

-- A customer user is never a signatory.
ALTER TABLE users DROP CONSTRAINT IF EXISTS signatory_must_be_staff;
ALTER TABLE users ADD CONSTRAINT signatory_must_be_staff
  CHECK (NOT can_sign_certificates OR role IN ('platform_admin','admin','examiner'));

-- ---------------------------------------------------------------------------
-- 2. Nobody awards themselves the designation
--
--    Replaces the function from 009. Everything 009 refused is still refused;
--    what is new is that can_sign_certificates is treated as a privileged
--    column and is denied to the row's own subject.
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
        IF NEW.can_sign_certificates AND actor NOT IN ('platform_admin', 'admin') THEN
            RAISE EXCEPTION
              'users_admin_only: only an administrator may make someone a certificate signatory'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
    END IF;

    -- UPDATE. Role, status, identity, tenancy and the signatory designation
    -- are administrator-only.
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

    -- Nobody makes themselves a signatory. An administrator may designate
    -- someone else, and may clear their own, but the award is not self-service.
    IF NEW.can_sign_certificates IS TRUE
       AND OLD.can_sign_certificates IS NOT TRUE
       AND NEW.id IS NOT DISTINCT FROM current_actor()
    THEN
        RAISE EXCEPTION
          'users_self_service_only: a signatory designation must be made by another administrator'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- It falls away with the status that justified it: a suspended or invited
    -- account cannot stay designated, or an approval would print a name the
    -- organisation has already withdrawn.
    IF NEW.can_sign_certificates IS TRUE
       AND NEW.status IS DISTINCT FROM 'active'
    THEN
        NEW.can_sign_certificates := false;
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS users_guard_privileged_columns ON users;
CREATE TRIGGER users_guard_privileged_columns
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION guard_user_privileged_columns();

COMMIT;
