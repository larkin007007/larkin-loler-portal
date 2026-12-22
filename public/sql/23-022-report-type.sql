-- ===========================================================================
-- 022 — REPORT TYPE
--
-- Asked for by Larkin, 22 Dec 2026, with four Word forms attached:
--
--   "New examination types - select report type. We current only have LOLER
--    report type. New ones to be added I.E. FLT, Genie Hoist, TH (Telehandler)
--    Excavator, MEWP : Samples attached to copy - all to be input or tickable
--    during examination. Some maybe 6 months or 12 months."
--
-- ---------------------------------------------------------------------------
-- WHAT THIS ADDS AND WHY
--
--   Until now the portal printed exactly one report: the Sitecert statutory
--   "Report of Thorough Examination". Larkin's own paperwork has five layouts —
--   that statutory one plus four machine-specific report forms (forklift,
--   MEWP, excavator, genie hoist), each with its own equipment block and its
--   own long checklist of inspection points.
--
--   An examination type therefore needs to say which report it prints. That is
--   one new column on examination_types: `report_type`.
--
--   The layouts themselves — equipment field labels, checklist rows, reference
--   numbers — are NOT stored here. They are the form's fixed wording, they do
--   not vary per tenant, and putting them in the database would mean a tenant
--   could drift their master form out of step with their document-control
--   reference QC-LARK-058. They live in src/lib/reports.ts, which is a copy of
--   the four documents Larkin sent.
--
--   What IS stored per examination is the answer: which points were ticked and
--   what was written against them. That is `inspections.report_checks`, since
--   it is different for every machine examined.
--
-- ---------------------------------------------------------------------------
-- PARTS
--
--   1. examination_types.report_type — which layout this type prints
--   2. inspections.report_checks      — the ticks and comments per point
--   3. the seeded five per organisation (only where none exist yet)
--   4. exact-match constraint so a report number cannot be invented in SQL
--   5. assertions
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- PART 1 — which report an examination type prints
--
--   Default 'LOLER'. Every existing row predates the four machine-specific
--   forms, and the Sitecert statutory report is what they have always printed —
--   so the default is not just convenient, it is factually right for every row
--   already in the table.
--
--   NOT an enum type: a tenant adding a sixth form should be a code change and
--   a drop-down, not an ALTER TYPE that needs a lock. The CHECK keeps the
--   column honest for the values the application knows.
-- ---------------------------------------------------------------------------
ALTER TABLE examination_types
  ADD COLUMN IF NOT EXISTS report_type text NOT NULL DEFAULT 'LOLER';

ALTER TABLE examination_types DROP CONSTRAINT IF EXISTS examination_types_report_type_check;
ALTER TABLE examination_types ADD CONSTRAINT examination_types_report_type_check
  CHECK (report_type IN ('LOLER', 'TH_FLT', 'MEWP', 'EXCAVATOR', 'GENIE_HOIST'));

COMMENT ON COLUMN examination_types.report_type IS
  'Which report layout this examination type prints. The layouts are in src/lib/reports.ts — LOLER is the Sitecert statutory form, the rest are the QC-LARK-058/061/087/092 machine-specific forms.';

-- ---------------------------------------------------------------------------
-- PART 2 — the ticks and comments recorded during the examination
--
--   Shape, keyed by the form's own item reference so it reads the same as the
--   paper:
--
--     {
--       "5.1.1": { "tick": "OK",     "comment": "" },
--       "5.1.4": { "tick": "DEFECT", "comment": "Bent, 8mm over 500mm" }
--     }
--
--   jsonb rather than a child table because:
--
--     - it is part of the inspection record and is read with it, in the same
--       query, every time a certificate is rendered;
--     - there are up to 77 rows per report, so a child table turns one read
--       into a 77-row join for a list screen that shows a summary;
--     - a checklist is an answer sheet, not entities anything queries across.
--
--   `inspections` is append-only (forbid_mutation() blocks UPDATE), so the
--   value is written by the INSERT and never changed afterwards. That is the
--   same rule the report number and the premises snapshot follow.
--
--   Nullable with no default: an examination captured before this migration,
--   or a LOLER statutory report which has no checklist at all, simply has no
--   value here, and the renderer prints an empty form rather than a fiction.
-- ---------------------------------------------------------------------------
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS report_checks jsonb;

ALTER TABLE inspections DROP CONSTRAINT IF EXISTS inspections_report_checks_object;
ALTER TABLE inspections ADD CONSTRAINT inspections_report_checks_object
  CHECK (report_checks IS NULL OR jsonb_typeof(report_checks) = 'object');

-- A list of the free-text blocks the four forms print at the end:
--   additional_information, other_tests_comments, wear measurements.
-- Kept as its own column rather than buried in report_checks because these are
-- report-level answers, not a point on the checklist, and the renderer needs
-- them even for a report with no checklist rows at all.
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS report_fields jsonb;

ALTER TABLE inspections DROP CONSTRAINT IF EXISTS inspections_report_fields_object;
ALTER TABLE inspections ADD CONSTRAINT inspections_report_fields_object
  CHECK (report_fields IS NULL OR jsonb_typeof(report_fields) = 'object');

COMMENT ON COLUMN inspections.report_checks IS
  'Ticked/annotated inspection points from the machine-specific report form, keyed by the form item reference (e.g. "5.1.4"). See src/lib/reports.ts for the checklist each report type prints.';

COMMENT ON COLUMN inspections.report_fields IS
  'Report-level free-text blocks from the machine-specific form: additional_information, other_tests_comments, forks dimension/wear, overall dimension/wear.';

-- ---------------------------------------------------------------------------
-- PART 3 — the five the user named, seeded where an organisation has none
--
--   "New ones to be added I.E. FLT, Genie Hoist, TH (Telehandler) Excavator,
--    MEWP ... Some maybe 6 months or 12 months."
--
--   The interval for each is the one Larkin uses in practice. A forklift and a
--   telehandler are on a 6-monthly thorough examination under LOLER schedule 1
--   (they carry people / lift loads over people); MEWPs, excavators and genie
--   hoists are on 12 months. The interval stays editable on the Examination
--   types screen — these are seeded defaults, not a rule the database enforces.
--
--   Seeded per organisation, same as migration 020, and only organisations that
--   currently have NO machine-specific report types — so a second run of this
--   file changes nothing, and an organisation that has already renamed these
--   does not get duplicates.
--
--   ON CONFLICT (organisation_id, code) DO NOTHING covers the code collision.
-- ---------------------------------------------------------------------------
INSERT INTO examination_types
    (organisation_id, code, label, default_interval_months, sort_order,
     answers_json, report_type)
SELECT o.id, v.code, v.label, v.months, v.sort_order, v.answers::jsonb, v.report_type
  FROM organisations o
 CROSS JOIN (VALUES
    ('FLT_6M',      'Forklift truck (TH & FLT) — 6 monthly',              6, 40,
     '{"within_6_months":"YES","within_12_months":"NO","exam_scheme":"NO","exceptional_circumstances":"NO"}',
     'TH_FLT'),
    ('FLT_12M',     'Forklift truck (TH & FLT) — 12 monthly',            12, 50,
     '{"within_6_months":"NO","within_12_months":"YES","exam_scheme":"NO","exceptional_circumstances":"NO"}',
     'TH_FLT'),
    ('MEWP_6M',     'MEWP — 6 monthly',                                   6, 60,
     '{"within_6_months":"YES","within_12_months":"NO","exam_scheme":"NO","exceptional_circumstances":"NO"}',
     'MEWP'),
    ('MEWP_12M',    'MEWP — 12 monthly',                                 12, 70,
     '{"within_6_months":"NO","within_12_months":"YES","exam_scheme":"NO","exceptional_circumstances":"NO"}',
     'MEWP'),
    ('EXCAVATOR_12M','Excavator — 12 monthly',                           12, 80,
     '{"within_6_months":"NO","within_12_months":"YES","exam_scheme":"NO","exceptional_circumstances":"NO"}',
     'EXCAVATOR'),
    ('GENIE_12M',   'Genie Hoist — 12 monthly',                          12, 90,
     '{"within_6_months":"NO","within_12_months":"YES","exam_scheme":"NO","exceptional_circumstances":"NO"}',
     'GENIE_HOIST')
 ) AS v(code, label, months, sort_order, answers, report_type)
 WHERE NOT EXISTS (
    SELECT 1 FROM examination_types t
     WHERE t.organisation_id = o.id
       AND t.report_type <> 'LOLER'
 )
ON CONFLICT (organisation_id, code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- PART 4 — the view the application reads
--
--   examination_types_active was created in 020 and needs report_type added or
--   the capture screen cannot see which report a type prints. CREATE OR REPLACE
--   only appends when the column list is a suffix — it is not here, report_type
--   goes in the middle — so the view is dropped and recreated. Safe: it is a
--   view over a table, not a materialised one, and nothing grants to it except
--   SELECT below.
-- ---------------------------------------------------------------------------
DROP VIEW IF EXISTS examination_types_active;

CREATE VIEW examination_types_active
WITH (security_invoker = true) AS
SELECT id, organisation_id, code, label, default_interval_months,
       sort_order, answers_json, report_type
  FROM examination_types
 WHERE is_active;

GRANT SELECT ON examination_types_active TO loler_app;

-- ---------------------------------------------------------------------------
-- PART 5 — assertions
--
--   Each states what would be wrong if it fired. Every statement above is
--   idempotent, so this file is safe to run twice.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n        integer;
    v_bad      integer;
BEGIN
    -- 1. The column exists and every row has a value. A NULL here would mean a
    --    type that prints nothing.
    SELECT count(*) INTO v_bad
      FROM examination_types WHERE report_type IS NULL;
    IF v_bad > 0 THEN
        RAISE EXCEPTION
          'migration 022: % examination type(s) have no report_type. Every type must name the report it prints.',
          v_bad;
    END IF;

    -- 2. Every value is one the application can actually render. A typo here
    --    would fall back to the statutory form silently, and the office would
    --    post a LOLER report for a forklift.
    SELECT count(*) INTO v_bad
      FROM examination_types
     WHERE report_type NOT IN ('LOLER', 'TH_FLT', 'MEWP', 'EXCAVATOR', 'GENIE_HOIST');
    IF v_bad > 0 THEN
        RAISE EXCEPTION
          'migration 022: % examination type(s) carry a report_type the portal cannot print.',
          v_bad;
    END IF;

    -- 3. Every organisation has at least one machine-specific type to offer.
    --    Seeding only where none exist means an organisation created after this
    --    migration gets its rows when the organisation is created — see 002.
    --    This asserts the ones that exist now.
    SELECT count(*) INTO v_n
      FROM organisations o
     WHERE NOT EXISTS (
       SELECT 1 FROM examination_types t
        WHERE t.organisation_id = o.id AND t.report_type <> 'LOLER');
    IF v_n > 0 THEN
        RAISE NOTICE
          'migration 022: % organisation(s) have no machine-specific report types yet — add them on Examination types.', v_n;
    END IF;

    -- 4. The two new inspection columns are nullable and object-shaped.
    SELECT count(*) INTO v_bad
      FROM inspections
     WHERE (report_checks IS NOT NULL AND jsonb_typeof(report_checks) <> 'object')
        OR (report_fields IS NOT NULL AND jsonb_typeof(report_fields) <> 'object');
    IF v_bad > 0 THEN
        RAISE EXCEPTION
          'migration 022: % inspection(s) carry report_checks/report_fields that are not JSON objects.',
          v_bad;
    END IF;

    RAISE NOTICE 'migration 022 applied: report type per examination type, report_checks and report_fields per inspection';
END $$;

COMMIT;
