-- ===========================================================================
-- 013 — examiners work in hivis; apply the Larkin brand to the two tenants
--
-- Two decisions from Larkin, 16 Dec 2026:
--
--   1. "hi-vis to all examiners". The theme stops being purely a personal
--      choice made once and forgotten: it is the role's working condition.
--      An examiner is on site, in daylight, on a phone, in gloves. hivis is
--      the outdoor palette — yellow ground, black ink, 2px borders, hard
--      offset shadow, squared corners. A new examiner account must start in
--      it without anyone remembering to set it.
--
--   2. The Larkin logo applies to both current organisations — but branding
--      must stay changeable, because a company that rebrands (or a second
--      tenant that signs up with its own brand) has to be able to change it.
--      So this writes a VALUE, not a constant: brand_json, editable through
--      the guard from 012 by that organisation's own administrator.
--
-- On (1): the default belongs to the table, not to a save-time convenience.
-- A column DEFAULT is the only place that makes "every new examiner" true
-- without depending on any code path remembering to do it. Existing rows are
-- backfilled once; after that an individual examiner may still choose paper
-- or workshop, because 012 already made theme self-service — the role sets
-- the starting point, it does not take the choice away.
--
-- The other roles keep paper. An administrator works at a desk; hivis at a
-- desk is a yellow screen for no reason.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. theme default by role
--
--    `users.theme` currently defaults to 'paper' for everyone. The default
--    has to be per-role, and a CHECK constraint cannot supply one, so a
--    BEFORE INSERT trigger sets it when the caller did not.
--
--    A trigger rather than a BEFORE INSERT default on the INSERT statement:
--    the application may insert without naming `theme` at all, and it may
--    insert for a customer role where hivis is wrong. Both cases are handled
--    in one place.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION default_user_theme() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    -- Only when the caller did not choose. The column default is 'paper', so
    -- 'paper' is indistinguishable from "not set" on INSERT; treat it as not
    -- set for the examiner role and nothing else.
    IF NEW.role = 'examiner' AND (NEW.theme IS NULL OR NEW.theme = 'paper') THEN
        NEW.theme := 'hivis';
    END IF;

    IF NEW.theme IS NULL THEN
        NEW.theme := 'paper';
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS users_default_theme ON users;
CREATE TRIGGER users_default_theme
  BEFORE INSERT ON users
  FOR EACH ROW EXECUTE FUNCTION default_user_theme();

-- Backfill the examiners who already exist. Explicitly, not through the
-- trigger: an INSERT trigger never fires for an UPDATE.
-- The self-service guard from 012 refuses a preference change that is not the
-- acting user's own — right for the application, wrong for a migration that has
-- no acting user at all. Set aside for this statement, in-transaction.
--
-- GUARDED ON EXISTENCE: `ALTER TABLE ... DISABLE TRIGGER <name>` is an ERROR if
-- the trigger is not there, and an error inside this transaction rolls the whole
-- migration back. 012 creates that trigger, so it is present whenever 013 runs
-- in order — but a partially restored database should not be able to turn a
-- backfill into a hard failure.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_trigger
                WHERE tgname = 'users_guard_privileged_columns'
                  AND tgrelid = 'public.users'::regclass)
    THEN
        ALTER TABLE users DISABLE TRIGGER users_guard_privileged_columns;

        UPDATE users SET theme = 'hivis' WHERE role = 'examiner' AND theme = 'paper';

        ALTER TABLE users ENABLE TRIGGER users_guard_privileged_columns;
    ELSE
        UPDATE users SET theme = 'hivis' WHERE role = 'examiner' AND theme = 'paper';
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. the Larkin brand, as a value
--
--    The real values from the shipped design export: --brand #e3000f (the red
--    pill in the wordmark) and the wordmark text. `logo_url` points at the
--    one file the app serves for it.
--
--    Written as brand_json only — the whitelist from 012 still applies, so a
--    typo here would be refused rather than stored.
--
--    The guard trigger refuses a write from a session with no role, and this
--    is not an application path. Set aside for the statement, in-transaction.
--    Guarded on existence, as in 012.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_trigger
                WHERE tgname = 'organisations_guard_writes'
                  AND tgrelid = 'public.organisations'::regclass)
    THEN
        ALTER TABLE organisations DISABLE TRIGGER organisations_guard_writes;

        UPDATE organisations
           SET brand_json = (brand_json - 'brand')
                            || jsonb_build_object('brand', '#e3000f',
                                                  'brand_ink', '#ffffff',
                                                  'logo_url', '/brand-logo.jpg')
         WHERE slug IN ('larkin', 'larkin-testing');

        ALTER TABLE organisations ENABLE TRIGGER organisations_guard_writes;
    ELSE
        UPDATE organisations
           SET brand_json = (brand_json - 'brand')
                            || jsonb_build_object('brand', '#e3000f',
                                                  'brand_ink', '#ffffff',
                                                  'logo_url', '/brand-logo.jpg')
         WHERE slug IN ('larkin', 'larkin-testing');
    END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 3. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgname = 'users_default_theme'
                      AND tgrelid = 'public.users'::regclass) THEN
        RAISE EXCEPTION 'migration 013: users_default_theme trigger is missing — new examiners would start in paper';
    END IF;

    -- No examiner may be left sitting on the default paper. The backfill above
    -- only moves examiners who were on 'paper' (the default), on purpose: an
    -- examiner who had already chosen workshop keeps it. So the assertion tests
    -- exactly what the update promised, not "every examiner is hivis" — which
    -- would turn a personal choice into a failed migration.
    SELECT count(*) INTO v_n FROM users WHERE role = 'examiner' AND theme = 'paper';
    IF v_n > 0 THEN
        RAISE EXCEPTION 'migration 013: % examiner(s) are still on the paper default', v_n;
    END IF;

    -- Branding must remain editable: the whitelist from 012 must still accept
    -- the value written above, and the parameter must be free to change.
    IF NOT brand_json_is_tenant_theme('{"brand":"#ff0000","logo_url":"/x.png"}'::jsonb) THEN
        RAISE EXCEPTION 'migration 013: the brand payload is no longer editable — check brand_json_is_tenant_theme()';
    END IF;

    SELECT count(*) INTO v_n
      FROM organisations
     WHERE slug IN ('larkin', 'larkin-testing')
       AND brand_json ->> 'brand' = '#e3000f'
       AND brand_json ->> 'logo_url' = '/brand-logo.jpg';
    IF v_n <> 2 THEN
        RAISE EXCEPTION 'migration 013: the Larkin brand was not applied to both organisations (% of 2)', v_n;
    END IF;

    RAISE NOTICE 'migration 013: examiners default to hivis; the Larkin brand is on both tenants and stays editable';
END $$;

COMMIT;
