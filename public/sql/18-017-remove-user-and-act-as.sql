-- ===========================================================================
-- 017 — removing a user, and acting as another user
--
-- Asked for by Larkin, 17 Dec 2026:
--
--   "can you allow admin to remove users completely but keep their name on the
--    history records.. as we can only use email address once - i need to
--    release chris@larkineng.com for actual site - i added by mistake."
--
--   "Make Administrator able to select to act as another user with switch back
--    to own account button. This allows full control as that user."
--
-- TWO THINGS, ONE FILE, because they are the same subject: what happens to an
-- account and who is really at the keyboard.
--
-- ---------------------------------------------------------------------------
-- PART 1 — REMOVING A USER
-- ---------------------------------------------------------------------------
--
-- The problem is not deleting the row. The problem is that `users.email_norm`
-- is UNIQUE across the whole table, so an address that was used by mistake is
-- burnt for ever: you cannot add chris@larkineng.com again because a suspended
-- account is still holding it.
--
-- There are two different people the word "remove" could mean, and they must
-- behave differently:
--
--   A. Somebody added by mistake who has never done anything.
--      There is nothing to keep. DELETE the row. The address is free, the
--      name is gone because there is nowhere it was ever written.
--
--   B. Somebody who has examinations, approvals, certificates or audit
--      entries against their name.
--      The row CANNOT be deleted, and the schema is right to refuse:
--        - inspections.examiner_id is ON DELETE RESTRICT (a report of
--          thorough examination must name the person who examined it);
--        - audit_events.actor_user_id, documents.uploaded_by,
--          inspection_reviews.reviewer_id and label_prints.printed_by are all
--          ON DELETE SET NULL — a hard delete would silently BLANK the name on
--          every record, which is the opposite of what was asked for.
--      So for these the account is tombstoned: status 'removed', the row
--      stays, the name stays on every history record that joins to it, and
--      the email address is released by rewriting email_norm to a value that
--      cannot collide.
--
-- which of the two happens is not a choice the administrator has to make. The
-- database counts the references and does the right one, and the screen says
-- which happened. A person with no history is deleted outright; a person with
-- history is removed from the list and their name is kept where it matters.
--
-- WHY email AND email_norm SPLIT
--
--   email        is what the record says the address was. It is history. It is
--                left exactly as it was so the audit trail still reads
--                "chris@larkineng.com".
--   email_norm   is the login key and the unique index. It is tombstoned to
--                'removed:<uuid>:<address>', which frees the real address.
--   Only email_norm is looked up at sign-in (auth.ts), so the tombstone costs
--   nothing and the address is reusable immediately.
--
-- ---------------------------------------------------------------------------
-- PART 2 — ACTING AS ANOTHER USER
-- ---------------------------------------------------------------------------
--
-- The flag lives on the SESSION, not in a cookie: `web_sessions.acting_as_user_id`.
--
-- A signed cookie would have needed a secret (APP_SECRET is not set in
-- production), would have been impossible to revoke without a database write
-- anyway, and would have been a second thing to keep in step with the session.
-- One nullable column on the row that already exists is simpler and is revoked
-- by the same stroke as the session itself.
--
-- WHAT "FULL CONTROL AS THAT USER" MEANS, AND WHAT IT MUST NOT MEAN
--
--   The effective identity — user_id, role, customer_id — becomes the target's
--   for every query and every RLS policy. So an administrator acting as an
--   examiner loses the administrator's powers while they are doing it, because
--   the session carries the examiner's role. That is the point: you see exactly
--   what they see, and the database refuses you exactly what it refuses them.
--   There is no "admin acting as a user but still admin underneath", because
--   that is not acting as them, it is impersonating them with a back door.
--
--   The real administrator is never lost: web_sessions.user_id is unchanged,
--   and every request re-reads it. The banner shows who you really are and
--   the switch-back button is always on screen.
--
--   Re-checked on EVERY request, not just when the switch is flipped: the real
--   account must still be an administrator, and the target must still exist,
--   still be in the same organisation, and still be active. A role can be
--   demoted or an account suspended while a session is open, and a stale
--   impersonation must not survive that.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. users gains the 'removed' state and the two stamps
-- ---------------------------------------------------------------------------
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_status_check;
ALTER TABLE users ADD CONSTRAINT users_status_check
  CHECK (status IN ('active','invited','suspended','locked','removed'));

-- When and by whom. Null for everybody who has not been removed.
ALTER TABLE users ADD COLUMN IF NOT EXISTS removed_at timestamptz;
ALTER TABLE users ADD COLUMN IF NOT EXISTS removed_by uuid REFERENCES users(id) ON DELETE SET NULL;

COMMENT ON COLUMN users.removed_at IS
  'Set when an account is tombstoned rather than deleted. The row survives '
  'because statutory records point at it; the email address is free.';

-- The tombstone address. Never selectable at sign-in because authenticate()
-- matches on email_norm only, and this value cannot be typed by a human.
-- Nothing else needed: `removed:` is not a valid local part of an address a
-- person would be given.

-- ---------------------------------------------------------------------------
-- 2. What points at this person
--
--    The answer decides delete-vs-keep. It is a function so the screen, the
--    action and the migration cannot drift apart on the definition of
--    "has history".
--
--    SECURITY INVOKER: the caller is loler_app inside a tenant transaction, so
--    RLS scopes every count. An administrator only ever counts their own
--    organisation's records, which is the only question being asked.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION user_history_refs(p_user_id uuid)
RETURNS TABLE (
    examinations     bigint,
    approvals        bigint,
    documents        bigint,
    labels_printed   bigint,
    audit_entries    bigint,
    accounts_created bigint
)
LANGUAGE sql
STABLE
AS $$
    SELECT
        (SELECT count(*) FROM inspections        WHERE examiner_id   = p_user_id),
        (SELECT count(*) FROM inspection_reviews WHERE reviewer_id   = p_user_id),
        (SELECT count(*) FROM documents          WHERE uploaded_by   = p_user_id),
        (SELECT count(*) FROM label_prints       WHERE printed_by    = p_user_id),
        (SELECT count(*) FROM audit_events       WHERE actor_user_id = p_user_id),
        (SELECT count(*) FROM users              WHERE created_by    = p_user_id);
$$;

COMMENT ON FUNCTION user_history_refs(uuid) IS
  'How many records name this person. Zero means the account may be deleted '
  'outright; anything above zero means the row must be kept, because the '
  'statutory records point at it and ON DELETE SET NULL would erase the name.';

REVOKE ALL ON FUNCTION user_history_refs(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION user_history_refs(uuid) TO loler_app;

-- ---------------------------------------------------------------------------
-- 3. Who may delete
--
--    009 restricted DELETE to platform_admin. That was right when "suspend" was
--    the only way somebody left. Now that an administrator can remove somebody
--    who was added by mistake, an administrator needs to be able to do it —
--    but an administrator is still not the platform owner, so a platform
--    administrator's row is out of reach. The trigger below makes that refusal
--    loud instead of a silent zero-row delete.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS users_delete_owner ON users;
CREATE POLICY users_delete_owner ON users
  FOR DELETE
  USING (
    organisation_id = current_org()
    AND (
      current_role_name() = 'platform_admin'
      OR (current_role_name() = 'admin' AND role <> 'platform_admin')
    )
  );

CREATE OR REPLACE FUNCTION guard_user_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    actor text := current_role_name();
BEGIN
    -- Migrations, the SQL editor and psql run outside the app and are not
    -- governed here (same reasoning as guard_user_privileged_columns).
    IF current_user <> 'loler_app' THEN
        RETURN OLD;
    END IF;

    IF OLD.role = 'platform_admin' AND actor <> 'platform_admin' THEN
        RAISE EXCEPTION
          'users_platform_admin_only: only a platform administrator may delete a platform administrator'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- The person at the keyboard cannot delete themselves mid-session: their
    -- own session row would be cascaded away and they would be signed out with
    -- no way to explain what happened.
    IF OLD.id = current_actor() THEN
        RAISE EXCEPTION
          'users_self_service_only: you cannot delete your own account'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS users_guard_delete ON users;
CREATE TRIGGER users_guard_delete
  BEFORE DELETE ON users
  FOR EACH ROW EXECUTE FUNCTION guard_user_delete();

-- ---------------------------------------------------------------------------
-- 4. The impersonation flag, on the session row
-- ---------------------------------------------------------------------------
ALTER TABLE web_sessions
  ADD COLUMN IF NOT EXISTS acting_as_user_id uuid REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS web_sessions_acting_as_idx
    ON web_sessions (acting_as_user_id);

COMMENT ON COLUMN web_sessions.acting_as_user_id IS
  'Set while an administrator is acting as another user. web_sessions.user_id '
  'stays the real administrator — this column is who the session is currently '
  'PRESENTING as. Cleared by the switch-back button and by signing out.';

-- ---------------------------------------------------------------------------
-- 5. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n integer;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conrelid = 'public.users'::regclass
           AND conname = 'users_status_check'
           AND pg_get_constraintdef(oid) LIKE '%removed%'
    ) THEN
        RAISE EXCEPTION
          'migration 017: users.status does not accept ''removed'' — an account could never be tombstoned';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_attribute
                    WHERE attrelid = 'public.users'::regclass
                      AND attname = 'removed_at' AND NOT attisdropped) THEN
        RAISE EXCEPTION 'migration 017: users.removed_at is missing';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_attribute
                    WHERE attrelid = 'public.web_sessions'::regclass
                      AND attname = 'acting_as_user_id' AND NOT attisdropped) THEN
        RAISE EXCEPTION 'migration 017: web_sessions.acting_as_user_id is missing';
    END IF;

    IF to_regprocedure('public.user_history_refs(uuid)') IS NULL THEN
        RAISE EXCEPTION 'migration 017: user_history_refs() is missing';
    END IF;

    IF NOT has_function_privilege('loler_app', 'user_history_refs(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'migration 017: loler_app cannot execute user_history_refs()';
    END IF;

    -- The delete trigger must exist, or an administrator could delete a
    -- platform administrator's row and the policy would just return zero rows
    -- with no explanation.
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgname = 'users_guard_delete' AND NOT tgisinternal) THEN
        RAISE EXCEPTION 'migration 017: users_guard_delete trigger is missing';
    END IF;

    -- The policy must let an administrator delete, or "remove user" is a
    -- button that silently does nothing.
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'users'
           AND policyname = 'users_delete_owner'
           AND cmd = 'DELETE'
           AND qual LIKE '%admin%'
    ) THEN
        RAISE EXCEPTION 'migration 017: no DELETE policy for the users table that an administrator can use';
    END IF;

    RAISE NOTICE 'migration 017: users may be removed (deleted when they have no history, tombstoned when they do), and an administrator may act as another user';
END $$;

COMMIT;
