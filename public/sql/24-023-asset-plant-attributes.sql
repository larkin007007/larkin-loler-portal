-- ===========================================================================
-- 023 — PLANT ATTRIBUTES ON THE ASSET
--
-- Asked for by Larkin, 22 Dec 2026:
--
--   "make will be manufacturer, Manuf. Date is DOM, Mast configuration and
--    Model and Reach will save as extra asset attributes but only show for
--    valid items i.e. plant."
--
-- ---------------------------------------------------------------------------
-- WHAT THIS ADDS
--
--   The QC-LARK machine-specific reports ask for things the asset register did
--   not hold: the model, the mast configuration, and the reach. Three new
--   columns on `assets`, so the capture screen can default them from what is
--   already known about the machine instead of making the examiner retype it
--   every six months.
--
--   "Manufacturer" is already the make, and `year_of_manufacture` is already
--   the date of manufacture — those two labels are the form's, not new
--   columns. Nothing here duplicates them.
--
--   Nullable, no default. Most assets on the register are not plant, and a
--   column that invents a value for a forklift's reach would be a lie on the
--   certificate.
--
-- ---------------------------------------------------------------------------
-- "ONLY SHOW FOR VALID ITEMS I.E. PLANT"
--
--   Which assets count as plant is decided in the application, not here: the
--   asset form shows these three only when the machine's equipment class or
--   category says it is plant (see PLANT_CLASSES in
--   src/app/app/assets/actions.ts). The columns stay on every row so a class
--   corrected later does not lose a value that was typed while it was thought
--   to be plant.
--
-- ---------------------------------------------------------------------------
-- PARTS
--
--   1. assets.model / mast_configuration / reach_mm
--   2. assertions
-- ===========================================================================

BEGIN;

ALTER TABLE assets ADD COLUMN IF NOT EXISTS model text;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS mast_configuration text;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS reach_mm integer;

COMMENT ON COLUMN assets.model IS
  'Machine model, as printed on the QC-LARK machine-specific reports (e.g. 8FBE25). Shown on the asset form only for plant.';
COMMENT ON COLUMN assets.mast_configuration IS
  'Mast configuration for a forklift / telehandler (e.g. "2-stage duplex"). Form-specific: only appears on the TH & FLT report.';
COMMENT ON COLUMN assets.reach_mm IS
  'Reach in millimetres — the "Reach" box on the TH & FLT report. Integer because the form is filled in mm and a decimal would not print cleanly.';

DO $$
DECLARE
    v_bad integer;
BEGIN
    -- The three columns exist.
    SELECT count(*) INTO v_bad
      FROM pg_attribute
     WHERE attrelid = 'assets'::regclass
       AND attname IN ('model', 'mast_configuration', 'reach_mm')
       AND attnum > 0 AND NOT attisdropped;
    IF v_bad <> 3 THEN
        RAISE EXCEPTION
          'migration 023: expected 3 new asset columns, found % — the ALTERs did not apply.',
          v_bad;
    END IF;

    -- Reach is a length in mm: zero or negative is not a length.
    SELECT count(*) INTO v_bad
      FROM assets WHERE reach_mm IS NOT NULL AND reach_mm <= 0;
    IF v_bad > 0 THEN
        RAISE EXCEPTION
          'migration 023: % asset(s) have a reach_mm that is not a positive length.',
          v_bad;
    END IF;

    RAISE NOTICE 'migration 023 applied: assets.model, assets.mast_configuration, assets.reach_mm';
END $$;

COMMIT;
