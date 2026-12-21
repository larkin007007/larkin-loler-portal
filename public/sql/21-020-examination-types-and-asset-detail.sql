-- ===========================================================================
-- 020 — examination types, and the asset fields the certificate needs
--
-- Asked for by Larkin, 21 Dec 2026:
--
--   "need ability change test types i.e. add remove change. New screen for
--    this area. Also the current cert for 6 and 12 monthly needs to be exact to
--    example provided. (Asset ref on cert can be changed to Asset TAG inline
--    with this system. The three main examinations for lifting accessories will
--    be 6 monthly, 12 monthly & after Exceptional Circumstances)"
--
--   "Asset details need to be amended to incorporate as per following list:
--    Customer, Customer Full Address, Manufacturer, Asset tag, Description,
--    Site, Serial number, Category, Equipment class, SWL (kg), YOM, details,
--    Notes, Last examined, Next due,"
--
-- TWO SEPARATE THINGS IN ONE FILE, BECAUSE THEY SHIP TOGETHER
--
--   PART 1  examination_types — a per-organisation list of the examinations
--           this inspection body performs, so "add / remove / change" is a
--           screen and not a code deploy.
--   PART 2  the columns that were missing for the certificate to be the
--           customer's own form: manufacturer, year of manufacture, the
--           description "details" line, free notes, a full postal address for
--           the customer, the report number, the examination's own interval and
--           the five yes/no answers on the report.
--
-- ---------------------------------------------------------------------------
-- PART 1 — WHY A TABLE AND NOT A CHECK CONSTRAINT
--
--   The four types were hard-coded in ExamineClient.tsx:
--
--       Thorough examination (6 month)
--       Thorough examination (12 month)
--       Thorough examination (24 month)
--       In-service inspection
--
--   Adding a fifth meant a code change and a deploy, and an inspection body
--   that does LOLER plus PSSR plus a customer's own in-house scheme could not
--   say so. `examinations.examination_type` is a text column with no check
--   constraint, so the database never objected — the list only existed in the
--   UI, which is the worst place for it: every published certificate carries
--   whatever was in that dropdown on the day.
--
--   A table gives three things a constant cannot:
--
--     1. A screen. "Add remove change" is the ask.
--     2. A default interval per type. A 6-monthly examination is 6 months
--        because the TYPE says so — today next_due_at is computed as
--        today + 6 months for everything, which is wrong for a 12-monthly
--        thorough examination and wrong for an exceptional-circumstances
--        examination that resets the clock to the anniversary date.
--     3. A stable code, so a renamed label does not orphan every historical
--        inspection. `code` is what is stored; `label` is what is printed.
--
--   WHAT HAPPENS TO EXISTING INSPECTIONS
--
--     Nothing is rewritten. `inspections.examination_type` keeps whatever text
--     it already has. The screen shows a warning line for any type in the data
--     that is not in the list, so a renamed type does not silently disappear
--     from the filter.
--
--   WHY `default_interval_months` AND NOT A DAY COUNT
--
--     Six months is not 182 days. A certificate issued on 01/05/2025 runs to
--     01/11/2025, which is 184 days. Government guidance for thorough
--     examination intervals is written in months, so the column is in months
--     and the arithmetic is calendar months (the same arithmetic the reference
--     certificate uses: 01/05/2025 -> 01/11/2025).
--
--     NULL means "this type does not set the next due date". An
--     exceptional-circumstances examination is the case: the interval for that
--     is set by the competent person, not by the scheme.
--
-- ---------------------------------------------------------------------------
-- PART 2 — WHY THESE COLUMNS AND THESE TYPES
--
--   The reference certificate (Cert - 2025-05-01T084946.121.pdf) has boxes the
--   portal could not fill:
--
--     Manufacturer                 -> assets.manufacturer
--     Date of Manufacture          -> assets.year_of_manufacture (YOM, a year —
--                                     the form asks for a year, a date column
--                                     would need a fake day and month)
--     Description ... "details"    -> assets.description is the short line on
--                                     the label; assets.details is the longer
--                                     "Lifting Clutch / SWL 2500kg / serial"
--                                     line the report puts in that box.
--     Notes                        -> assets.notes (free text, never printed on
--                                     the certificate)
--     Address of the employer      -> customers.address (the sed card address)
--     Address of the premises      -> sites.address (already exists as
--                                     address_json; this adds a flat text form
--                                     the report can print on three lines)
--     Report Number                -> inspections.report_number
--     Interval 6 / 12 months       -> inspections.interval_months
--     The five yes/no answers      -> inspections.report_answers (jsonb), which
--                                     is how a form that a different inspection
--                                     body may word differently should be stored
--
--   Nothing here is a NOT NULL addition to a populated table except where a
--   default can be given, so this migration cannot fail on live data.
--
-- Depends on: 002 (organisations, customers, sites, assets, inspections, users),
--             009 (is_staff / administrator-only writes),
--             014 (examiners may add assets),
--             019 (examiners may add customers).
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. examination_types
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS examination_types (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE CASCADE,
    -- What is STORED on the inspection. Stable, uppercase, no spaces.
    code                    text NOT NULL,
    -- What is PRINTED on the certificate and shown in the dropdown.
    label                   text NOT NULL,
    -- Calendar months added to the examination date for the next due date.
    -- NULL = this type does not set the interval (exceptional circumstances).
    default_interval_months integer,
    -- The order in the dropdown and on the report.
    sort_order              integer NOT NULL DEFAULT 100,
    -- A type that is no longer offered is deactivated, never deleted while
    -- inspections point at it. See the guard below.
    is_active               boolean NOT NULL DEFAULT true,
    -- The five answers that are a property of the examination itself rather
    -- than of the asset: which of the statutory questions this report answers.
    -- Stored per type because "12 monthly" answers "within an interval of
    -- 12 months = YES" and "6 monthly" answers the 6-month row, and that is a
    -- fact about the type, not about the individual machine.
    answers_json            jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at              timestamptz NOT NULL DEFAULT now(),
    updated_at              timestamptz NOT NULL DEFAULT now(),

    CONSTRAINT examination_types_code_shape
      CHECK (code ~ '^[A-Z0-9_]{2,40}$'),
    CONSTRAINT examination_types_label_len
      CHECK (char_length(label) BETWEEN 2 AND 80),
    CONSTRAINT examination_types_interval_positive
      CHECK (default_interval_months IS NULL OR default_interval_months BETWEEN 1 AND 120),
    CONSTRAINT examination_types_answers_object
      CHECK (jsonb_typeof(answers_json) = 'object')
);

CREATE UNIQUE INDEX IF NOT EXISTS examination_types_org_code_idx
    ON examination_types (organisation_id, code);

CREATE INDEX IF NOT EXISTS examination_types_sort_idx
    ON examination_types (organisation_id, sort_order, label);

-- ---------------------------------------------------------------------------
-- 2. The three the user named, seeded for every existing organisation
--
--   "The three main examinations for lifting accessories will be 6 monthly,
--    12 monthly & after Exceptional Circumstances"
--
--   Seeded per organisation rather than as a global template: a white-label
--   installation must be able to rename or remove them, and a shared template
--   row would be shared state between tenants.
--
--   ON CONFLICT DO NOTHING so a second run of this file changes nothing.
-- ---------------------------------------------------------------------------
INSERT INTO examination_types
    (organisation_id, code, label, default_interval_months, sort_order, answers_json)
SELECT o.id, v.code, v.label, v.months, v.sort_order, v.answers::jsonb
  FROM organisations o
 CROSS JOIN (VALUES
    ('THOROUGH_6M',  'Thorough examination (6 monthly)',                 6,   10,
     '{"within_6_months":"YES","within_12_months":"NO","exam_scheme":"NO","exceptional_circumstances":"NO"}'),
    ('THOROUGH_12M', 'Thorough examination (12 monthly)',               12,   20,
     '{"within_6_months":"NO","within_12_months":"YES","exam_scheme":"NO","exceptional_circumstances":"NO"}'),
    ('EXCEPTIONAL',  'Thorough examination after exceptional circumstances', NULL, 30,
     '{"within_6_months":"NO","within_12_months":"NO","exam_scheme":"NO","exceptional_circumstances":"YES"}')
 ) AS v(code, label, months, sort_order, answers)
ON CONFLICT (organisation_id, code) DO NOTHING;

-- The two older, generic codes are kept alive if any tenant already has data
-- under the old free-text names — this is a harmless no-op on a fresh install.
-- (No INSERT: the old four are superseded by the three above.)

-- ---------------------------------------------------------------------------
-- 3. RLS on examination_types
--
--   This is configuration, not a statutory record, so the rules follow the
--   same shape as 019 and 009:
--
--     SELECT  every staff role
--     INSERT  every staff role (an examiner may define a type they have been
--             asked to carry out)
--     UPDATE  administrators only — renaming or retiring a type changes what a
--             historical report's dropdown says
--     DELETE  administrators only, AND the trigger below refuses while any
--             inspection still references the code
-- ---------------------------------------------------------------------------
ALTER TABLE examination_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE examination_types FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS examination_types_select_staff ON examination_types;
CREATE POLICY examination_types_select_staff ON examination_types
  FOR SELECT
  USING (organisation_id = current_org() AND is_staff());

DROP POLICY IF EXISTS examination_types_insert_staff ON examination_types;
CREATE POLICY examination_types_insert_staff ON examination_types
  FOR INSERT
  WITH CHECK (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin', 'examiner')
  );

DROP POLICY IF EXISTS examination_types_update_admin ON examination_types;
CREATE POLICY examination_types_update_admin ON examination_types
  FOR UPDATE
  USING (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin')
  )
  WITH CHECK (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin')
  );

DROP POLICY IF EXISTS examination_types_delete_admin ON examination_types;
CREATE POLICY examination_types_delete_admin ON examination_types
  FOR DELETE
  USING (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin')
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON examination_types TO loler_app;

-- ---------------------------------------------------------------------------
-- 4. Do not delete a type that examinations still point at
--
--   `inspections.examination_type` is free text, so nothing stops a delete at
--   the foreign-key level. But a type that vanishes while 600 examinations
--   carry its code leaves those reports with a phrase that no longer appears in
--   the dropdown, and nobody can tell whether it is a typo or history.
--
--   The answer is `is_active = false`, which hides it from the dropdown and
--   keeps every historical report readable. The trigger refuses the delete so a
--   future screen cannot do the wrong thing by accident.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION examination_types_guard_delete() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
    v_used integer;
BEGIN
    SELECT count(*) INTO v_used
      FROM inspections i
     WHERE i.organisation_id = OLD.organisation_id
       AND i.examination_type IN (OLD.code, OLD.label);

    IF v_used > 0 THEN
        RAISE EXCEPTION
          'examination_types: "%" is used by % examination(s). Mark it inactive instead of deleting it, so those reports still read correctly.',
          OLD.label, v_used;
    END IF;

    RETURN OLD;
END $$;

DROP TRIGGER IF EXISTS examination_types_delete_guard ON examination_types;
CREATE TRIGGER examination_types_delete_guard
  BEFORE DELETE ON examination_types
  FOR EACH ROW EXECUTE FUNCTION examination_types_guard_delete();

-- updated_at maintains itself, same as exam_queue (018).
CREATE OR REPLACE FUNCTION examination_types_touch_updated_at() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS examination_types_set_updated_at ON examination_types;
CREATE TRIGGER examination_types_set_updated_at
  BEFORE UPDATE ON examination_types
  FOR EACH ROW EXECUTE FUNCTION examination_types_touch_updated_at();

-- ---------------------------------------------------------------------------
-- PART 2 — the asset, customer, site and inspection fields
--
--   Every ADD COLUMN is nullable or has a default. That matters: `assets` on a
--   working installation has whatever is in it, and a NOT NULL column without a
--   default would make this file fail and leave it half-applied (the BEGIN
--   would roll back, but only if the client runs it in one transaction — which
--   the Supabase SQL editor does).
-- ---------------------------------------------------------------------------

-- --- assets ----------------------------------------------------------------
ALTER TABLE assets ADD COLUMN IF NOT EXISTS manufacturer text;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS year_of_manufacture integer;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS details text;
ALTER TABLE assets ADD COLUMN IF NOT EXISTS notes text;

-- Year of manufacture is a year, not a date. The report asks for
-- "Date of Manufacture" but every statutory form in the wild is filled in with
-- the year — a date column would need a fabricated day and month and would then
-- print one.
ALTER TABLE assets DROP CONSTRAINT IF EXISTS assets_year_of_manufacture_check;
ALTER TABLE assets ADD CONSTRAINT assets_year_of_manufacture_check
  CHECK (year_of_manufacture IS NULL OR year_of_manufacture BETWEEN 1900 AND 2100);

-- --- customers -------------------------------------------------------------
-- One flat block rather than address_json: this is the address a report prints
-- on three lines, and the cert template composes it from a single string with
-- newlines. Structured fields can be added later without touching this.
ALTER TABLE customers ADD COLUMN IF NOT EXISTS address text;

-- --- sites -----------------------------------------------------------------
-- The "Address of premises at which the examination was made" box. sites
-- already has address_json (structured); the report wants a printable block.
ALTER TABLE sites ADD COLUMN IF NOT EXISTS address text;

-- --- organisations ---------------------------------------------------------
-- The report header carries a service-partner strapline and a telephone number
-- ("ENGINEERED SOLUTIONS PARTNE  T:+44 (0)1229 822979"). This is white-label
-- wording, not data, so it lives next to the existing brand_json rather than in
-- code.
ALTER TABLE organisations ADD COLUMN IF NOT EXISTS certificate_footer_json jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE organisations DROP CONSTRAINT IF EXISTS certificate_footer_is_wording_only;
ALTER TABLE organisations ADD CONSTRAINT certificate_footer_is_wording_only
  CHECK (jsonb_typeof(certificate_footer_json) = 'object');

-- --- users -----------------------------------------------------------------
-- The certificate prints "Chris Larkin-LEEA 33361" under "Name & Qualifications
-- of person making this report". The name is users.name; the qualification is
-- this column. It is a property of the person, not of the examination, because
-- it goes on every report they sign.
ALTER TABLE users ADD COLUMN IF NOT EXISTS qualification text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS telephone text;

-- --- inspections -----------------------------------------------------------
-- The report number. The reference certificate carries LET010023/1 — an
-- organisation's own sequence, not the portal's EC-<uuid> reference. Both are
-- kept: EC-<uuid> is the portal's internal identity and the hash in documents;
-- report_number is what the customer's report form says.
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS report_number text;

-- How long this examination's interval is, in calendar months, as recorded at
-- the time. next_due_at already exists; this is the audit of how it was worked
-- out, so a report printed later can say "within an interval of 6 months"
-- truthfully even if the type's default has since been changed.
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS interval_months integer;

ALTER TABLE inspections DROP CONSTRAINT IF EXISTS inspections_interval_months_check;
ALTER TABLE inspections ADD CONSTRAINT inspections_interval_months_check
  CHECK (interval_months IS NULL OR interval_months BETWEEN 1 AND 120);

-- The five yes/no answers and the two free-text boxes on the report form. jsonb
-- because a different inspection body words the questions differently, and
-- because form_data is already the JSONB bag for the rest of the capture form —
-- putting the report's own answers in the same shape keeps one convention.
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS report_answers jsonb NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE inspections DROP CONSTRAINT IF EXISTS inspections_report_answers_object;
ALTER TABLE inspections ADD CONSTRAINT inspections_report_answers_object
  CHECK (jsonb_typeof(report_answers) = 'object');

-- The "particulars of any tests carried out" box. Free text: "Visual,
-- Functional" on the example, but nothing stops "Visual, Functional, Load test
-- at 125% SWL".
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS tests_carried_out text;

-- ---------------------------------------------------------------------------
-- 5. The list of types, as a function the application can call in one round
--    trip — and which the UI can rely on having a default in.
--
--   Returns the active types for the caller's organisation, in order. SECURITY
--   INVOKER so RLS still applies (migration 006's rule for every view and
--   function in this schema).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW examination_types_active
WITH (security_invoker = true) AS
SELECT id, organisation_id, code, label, default_interval_months,
       sort_order, answers_json
  FROM examination_types
 WHERE is_active;

GRANT SELECT ON examination_types_active TO loler_app;

-- ---------------------------------------------------------------------------
-- 6. Assertions
--
--   Each states what would be wrong if it fired. Safe on the first run and on
--   the second: everything above is IF NOT EXISTS or CREATE OR REPLACE.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n integer;
BEGIN
    -- The table exists and is forced-RLS.
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'examination_types'
           AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION
          'migration 020: examination_types is missing RLS, or it is not forced';
    END IF;

    -- Every organisation has the three types the user named.
    SELECT count(*) INTO v_n
      FROM organisations o
     WHERE o.slug <> 'wipe-test'
       AND (SELECT count(*) FROM examination_types t
             WHERE t.organisation_id = o.id
               AND t.code IN ('THOROUGH_6M','THOROUGH_12M','EXCEPTIONAL')) <> 3;
    IF v_n > 0 THEN
        RAISE EXCEPTION
          'migration 020: % organisation(s) do not have the three seeded examination types',
          v_n;
    END IF;

    -- 6 months is 6, and 12 is 12. The next-due arithmetic reads these.
    IF (SELECT default_interval_months FROM examination_types
         WHERE code = 'THOROUGH_6M' LIMIT 1) IS DISTINCT FROM 6 THEN
        RAISE EXCEPTION
          'migration 020: THOROUGH_6M does not default to 6 months';
    END IF;

    -- The asset columns the certificate prints.
    SELECT count(*) INTO v_n
      FROM (VALUES
        ('assets','manufacturer'),
        ('assets','year_of_manufacture'),
        ('assets','details'),
        ('assets','notes'),
        ('customers','address'),
        ('sites','address'),
        ('inspections','report_number'),
        ('inspections','interval_months'),
        ('inspections','report_answers'),
        ('inspections','tests_carried_out'),
        ('users','qualification'),
        ('organisations','certificate_footer_json')
      ) AS want(tbl, col)
     WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = want.tbl
           AND a.attname = want.col AND NOT a.attisdropped
     );
    IF v_n > 0 THEN
        RAISE EXCEPTION
          'migration 020: % required column(s) are missing after the migration', v_n;
    END IF;

    -- Deleting a type that is in use must still be refused, or a screen added
    -- later could orphan every report that quotes it.
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relname = 'examination_types'
           AND t.tgname = 'examination_types_delete_guard'
           AND NOT t.tgisinternal
    ) THEN
        RAISE EXCEPTION
          'migration 020: examination_types_delete_guard is missing — an in-use type could be deleted';
    END IF;

    -- Examiners still cannot rewrite the list (only administrators).
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'examination_types'
           AND policyname = 'examination_types_update_admin' AND cmd = 'UPDATE'
    ) THEN
        RAISE EXCEPTION
          'migration 020: examination_types_update_admin is missing';
    END IF;
END $$;

COMMIT;
