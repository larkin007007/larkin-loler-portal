-- ===========================================================================
-- 019 — examiners may create customers
--
-- Asked for by Larkin: "allow examiners to add customers - they need this
-- ability along with allow add customers during import."
--
-- WHAT CHANGES, AND WHAT DOES NOT
--
--   INSERT on customers   now allowed for platform_admin, admin, examiner
--   UPDATE on customers   unchanged — administrators only
--   DELETE on customers   unchanged — administrators only
--
-- The distinction is deliberate. Creating a customer is the same kind of act as
-- creating an asset: an examiner standing in front of a machine that is not on
-- the register yet should be able to put it there, and that needs the customer
-- row. Changing or removing an existing customer record — renaming it, editing
-- its account ref, deleting it — is a change to something other people's assets
-- and certificates already point at, so it stays with administrators.
--
-- Depends on: 009-admin-only-writes (the policy this replaces),
--             014-untested-assets (which made the same change for assets).
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

DROP POLICY IF EXISTS customers_write_admin ON customers;
DROP POLICY IF EXISTS customers_insert_staff ON customers;

CREATE POLICY customers_insert_staff ON customers
  FOR INSERT
  WITH CHECK (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin', 'examiner')
  );

-- ---------------------------------------------------------------------------
-- Assertions
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'customers'
           AND policyname = 'customers_insert_staff' AND cmd = 'INSERT'
    ) THEN
        RAISE EXCEPTION
          'migration 019: customers_insert_staff is missing — examiners still cannot create customers';
    END IF;

    -- An examiner must NOT be able to rewrite or remove a customer.
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'customers'
           AND policyname = 'customers_update_admin' AND cmd = 'UPDATE'
    ) THEN
        RAISE EXCEPTION
          'migration 019: customers_update_admin is missing — customers became editable by more than administrators';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'customers'
           AND policyname = 'customers_delete_admin' AND cmd = 'DELETE'
    ) THEN
        RAISE EXCEPTION
          'migration 019: customers_delete_admin is missing — customers became deletable by more than administrators';
    END IF;

    IF has_table_privilege('loler_public', 'customers', 'INSERT') THEN
        RAISE EXCEPTION 'migration 019: the anonymous role can insert customers';
    END IF;

    RAISE NOTICE 'migration 019: examiners may create customers; update and delete remain administrator-only';
END $$;

COMMIT;
