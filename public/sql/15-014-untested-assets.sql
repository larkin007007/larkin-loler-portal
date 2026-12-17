-- ===========================================================================
-- 014 — an asset that has never been examined is not "in test"
--
-- Found by Larkin on the live data, 16 Dec 2026: "once added it shows as in
-- test — however it hasn't been certified so should not state this."
--
-- They are right, and it is the liability rule again. `assets.status` defaults
-- to 'in_test' (schema.sql line 117). So the moment an administrator types a
-- new asset into the register, the register — and any label already printed
-- against it — asserts that a current thorough examination is in place. It is
-- not. Nobody has looked at the equipment.
--
-- That is precisely the state the spec forbids: "If a label asserts an asset is
-- in test while the business knows it is locked out, that label is evidence you
-- produced." An asset that has never been examined is not locked out, but it is
-- certainly not in test, and the two must not share a word.
--
-- WHAT CHANGES
--
--   1. A fifth status: `never_tested`. It is not a colour variant of in_test,
--      it is a different statement: "this equipment has not been examined".
--      The register, the asset page and the public page all show it as DO NOT
--      USE, because that is the only safe reading of "no examination on record".
--
--   2. The column default moves from 'in_test' to 'never_tested'. A new asset
--      starts where the truth puts it, and only an issued certificate moves it
--      on — which is already what src/lib/issue.ts does on approval.
--
--   3. Existing rows that have no examination behind them are corrected. The
--      test is last_examined_at IS NULL AND no inspection rows at all: an asset
--      that has an inspection (even one awaiting approval) has genuinely been
--      looked at, so it is not "never tested" — it is in the approval queue.
--
--   4. Examiners may add an asset. "Upon adding an asset as an inspector it
--      should ask to perform test straight away." A person standing at a piece
--      of equipment they have just found should be able to record it and examine
--      it without going back to the office. Migration 009 restricted INSERT on
--      assets to administrators; this widens that to staff, and only for INSERT
--      — an examiner does not get to edit or delete the register.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The fifth status
--
--    The CHECK is a true enum of what the register may say. `never_tested`
--    joins the four states rather than being smuggled in as an "overdue with a
--    null date", because a null next-due date is exactly the case the old
--    derivation got wrong: `statusFor()` cannot run on a date that is not there.
-- ---------------------------------------------------------------------------
ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_status_check;

ALTER TABLE assets ADD CONSTRAINT assets_status_check
  CHECK (status IN ('never_tested', 'in_test', 'due_soon', 'overdue', 'out_of_service'));

-- A new asset has not been examined. It must not default to a claim it cannot
-- support. Only an issued certificate moves it to in_test / due_soon / overdue
-- (src/lib/issue.ts), or a failed examination to out_of_service.
ALTER TABLE assets ALTER COLUMN status SET DEFAULT 'never_tested';

-- ---------------------------------------------------------------------------
-- 2. Correct the rows that are already wrong
--
--    Narrow on purpose. An asset qualifies only if there is nothing behind it:
--    no last_examined_at and no inspection rows whatsoever. An asset with an
--    inspection awaiting approval has been examined and is simply not certified
--    yet; calling that "never tested" would understate work the examiner did.
--
--    Only rows currently claiming in_test are touched. Anything already
--    overdue, due_soon or out_of_service has a stronger statement attached and
--    is left alone.
-- ---------------------------------------------------------------------------
UPDATE assets a
   SET status = 'never_tested',
       updated_at = now()
 WHERE a.status = 'in_test'
   AND a.last_examined_at IS NULL
   AND NOT EXISTS (
         SELECT 1 FROM inspections i WHERE i.asset_id = a.id
       );

-- ---------------------------------------------------------------------------
-- 3. An examiner may add an asset
--
--    INSERT only. The UPDATE and DELETE policies keep the administrator-only
--    check from 009: an examiner records equipment they have found, they do not
--    rewrite the register.
--
--    This deliberately deviates from the Ch.11 role table, which lists
--    "Create and sign inspections, upload photos" for examiner and does not
--    mention adding equipment. That table was written for a back-office
--    workflow where the office onboards kit before anyone visits. Larkin's
--    instruction of 16 Dec 2026 is the field-first workflow: the examiner adds
--    it and examines it immediately.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS assets_write_admin ON assets;

CREATE POLICY assets_write_admin ON assets
  FOR INSERT
  WITH CHECK (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin', 'examiner')
  );

-- ---------------------------------------------------------------------------
-- 4. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n int;
    v_def text;
BEGIN
    -- The vocabulary must accept the new state ...
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conname = 'assets_status_check'
         AND conrelid = 'public.assets'::regclass
         AND pg_get_constraintdef(oid) LIKE '%never_tested%'
    ) THEN
        RAISE EXCEPTION 'migration 014: assets_status_check does not allow never_tested';
    END IF;

    -- ... and it must be what a new row gets.
    SELECT column_default INTO v_def
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'assets' AND column_name = 'status';
    IF v_def IS NULL OR v_def NOT LIKE '%never_tested%' THEN
        RAISE EXCEPTION 'migration 014: assets.status still defaults to % — a new asset would claim to be in test', coalesce(v_def, 'nothing');
    END IF;

    -- No asset may remain in_test with no examination behind it.
    SELECT count(*) INTO v_n
      FROM assets a
     WHERE a.status = 'in_test'
       AND a.last_examined_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM inspections i WHERE i.asset_id = a.id);
    IF v_n > 0 THEN
        RAISE EXCEPTION 'migration 014: % asset(s) still claim in_test with no examination behind them', v_n;
    END IF;

    -- An examiner must be able to insert an asset.
    IF NOT EXISTS (
      SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'assets'
         AND policyname = 'assets_write_admin'
         AND cmd = 'INSERT'
         AND qual IS NULL
         AND with_check LIKE '%examiner%'
    ) THEN
        RAISE EXCEPTION 'migration 014: examiners cannot add an asset';
    END IF;

    -- ... but must not be able to edit or delete one.
    IF EXISTS (
      SELECT 1 FROM pg_policies
       WHERE schemaname = 'public' AND tablename = 'assets'
         AND cmd IN ('UPDATE', 'DELETE')
         AND coalesce(with_check, qual) LIKE '%examiner%'
    ) THEN
        RAISE EXCEPTION 'migration 014: an examiner gained write access to existing assets';
    END IF;

    RAISE NOTICE 'migration 014: an unexamined asset is never_tested, never in_test; examiners may add assets';
END $$;

COMMIT;
