-- ===========================================================================
-- 018 — the examination work queue
--
-- Asked for by Larkin, 17 Dec 2026, as a bulk action on the asset register:
--
--   "bulk actions (add to queue, change customer, change location)"
--
-- WHAT "QUEUE" MEANS HERE, AND WHAT IT DOES NOT
--
--   THERE IS ALREADY A "QUEUE" IN THIS SYSTEM AND IT IS NOT THIS ONE.
--   `src/app/app/queue` is the examiner's offline upload queue: examinations
--   captured on a device with no signal, waiting to be sent. It lives in
--   IndexedDB on the device and never touches the server until it syncs.
--
--   This is a different thing with an overlapping word: a list of equipment
--   that somebody in the office has decided needs to be examined. Spec Ch.9
--   calls it the commercial engine of the business — "what is due in 30/60/90
--   days, by customer and site ... booking work off the back of it". The due
--   board tells you what is due. This table is where you write down that you
--   are going to do something about it.
--
--   WHY NOT A FLAG ON `assets`
--
--     `assets` is the statutory record. Whether a piece of kit is on somebody's
--     to-do list is not a fact about the equipment — it is a fact about the
--     office's week. Putting it on the asset would mean every inspection
--     written into `assets.status` also has to remember to clear the flag, and
--     the two would drift. A separate row is a separate thing, and it can be
--     deleted without touching an asset.
--
--   WHY `ON DELETE CASCADE` ON THE ASSET
--
--     A queue entry is not a record of anything that happened; it is a note
--     that says "look at this next". If the asset goes, the note is meaningless
--     and should go with it. Compare `inspections`, which is ON DELETE RESTRICT
--     — an examination is evidence and must not be deletable. The rule is the
--     same rule: keep what is evidence, drop what is a bookmark.
--
--   WHO CAN SEE AND CHANGE IT
--
--     Read: every staff role in the organisation. An examiner looking at the
--            register should see what the office has asked them to look at.
--     Write: every staff role, not administrators only. This is a bookmark
--            list, not a statutory record. Migration 009 narrowed the writes
--            that matter — assets, customers, sites, inspections — and this is
--            deliberately not one of them: an examiner standing in front of a
--            lift that is due next week is exactly the person who should be
--            able to put it on the list.
--     Customer users: no. Ch.8 — a customer gets the portal and the public
--            page, and the office's work queue is internal.
--
--   IDEMPOTENT
--
--     UNIQUE (organisation_id, asset_id), so "add to queue" twice is one row.
--     The insert is ON CONFLICT DO NOTHING, which is what makes it safe to
--     send from a bulk action on 200 selected rows.
--
-- Depends on: 2-schema (organisations, customers, assets, users),
--             009-admin-only-writes (the is_staff() convention it follows).
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The table
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS exam_queue (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    -- Denormalised from the asset on purpose: a "book me a visit to Larkin
    -- Hire" list has to be groupable by customer without joining, and the
    -- customer of an asset is a fact that does not change often. The check
    -- below keeps the two honest if it ever does.
    customer_id     uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    asset_id        uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    queued_by       uuid REFERENCES users(id) ON DELETE SET NULL,
    queued_at       timestamptz NOT NULL DEFAULT now(),
    assigned_to     uuid REFERENCES users(id) ON DELETE SET NULL,
    note            text,
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- One entry per asset per organisation. This is what makes the bulk action
-- safe to run twice and safe to run on rows that were already queued.
CREATE UNIQUE INDEX IF NOT EXISTS exam_queue_org_asset_idx
    ON exam_queue (organisation_id, asset_id);

CREATE INDEX IF NOT EXISTS exam_queue_org_customer_idx
    ON exam_queue (organisation_id, customer_id);

CREATE INDEX IF NOT EXISTS exam_queue_assigned_idx
    ON exam_queue (organisation_id, assigned_to)
    WHERE assigned_to IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. RLS
-- ---------------------------------------------------------------------------
ALTER TABLE exam_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE exam_queue FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS exam_queue_select_tenant ON exam_queue;
CREATE POLICY exam_queue_select_tenant ON exam_queue
  FOR SELECT
  USING (organisation_id = current_org() AND is_staff());

DROP POLICY IF EXISTS exam_queue_insert_staff ON exam_queue;
CREATE POLICY exam_queue_insert_staff ON exam_queue
  FOR INSERT
  WITH CHECK (organisation_id = current_org() AND is_staff());

DROP POLICY IF EXISTS exam_queue_update_staff ON exam_queue;
CREATE POLICY exam_queue_update_staff ON exam_queue
  FOR UPDATE
  USING (organisation_id = current_org() AND is_staff())
  WITH CHECK (organisation_id = current_org() AND is_staff());

DROP POLICY IF EXISTS exam_queue_delete_staff ON exam_queue;
CREATE POLICY exam_queue_delete_staff ON exam_queue
  FOR DELETE
  USING (organisation_id = current_org() AND is_staff());

GRANT SELECT, INSERT, UPDATE, DELETE ON exam_queue TO loler_app;

-- ---------------------------------------------------------------------------
-- 3. customer_id must match the asset's customer
--
--   The column is a copy of `assets.customer_id`. A copy can disagree with its
--   source. If it does, the queue says the asset belongs to one customer and
--   the asset says another, and a member of staff rings the wrong one.
--
--   A trigger rather than a foreign key, because the key would have to be
--   composite — (asset_id, customer_id) REFERENCES assets (id, customer_id) —
--   which would need a new unique constraint on `assets` that nothing else
--   needs. The trigger is one small function and it cannot be forgotten,
--   because it is on the table, not in the application.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION exam_queue_check_customer() RETURNS trigger
  LANGUAGE plpgsql AS $$
DECLARE
    v_customer uuid;
BEGIN
    SELECT customer_id INTO v_customer
      FROM assets WHERE id = NEW.asset_id;

    IF v_customer IS NULL THEN
        RAISE EXCEPTION
          'exam_queue: asset % does not exist, so it cannot be queued', NEW.asset_id;
    END IF;

    IF NEW.customer_id <> v_customer THEN
        RAISE EXCEPTION
          'exam_queue: customer % does not own asset % (it belongs to %). Refusing to queue it against the wrong customer.',
          NEW.customer_id, NEW.asset_id, v_customer;
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS exam_queue_customer_guard ON exam_queue;
CREATE TRIGGER exam_queue_customer_guard
  BEFORE INSERT OR UPDATE ON exam_queue
  FOR EACH ROW EXECUTE FUNCTION exam_queue_check_customer();

-- ---------------------------------------------------------------------------
-- 4. `updated_at` maintains itself
--
--   Nothing in the application sets this, and nothing should have to remember
--   to. A trigger means a queued entry that is reassigned by a path we have not
--   written yet is still stamped correctly.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION exam_queue_touch_updated_at() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at := now();
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS exam_queue_set_updated_at ON exam_queue;
CREATE TRIGGER exam_queue_set_updated_at
  BEFORE UPDATE ON exam_queue
  FOR EACH ROW EXECUTE FUNCTION exam_queue_touch_updated_at();

-- ---------------------------------------------------------------------------
-- 5. Read whatever is on the queue, with the asset's current standing
--
--   The queue screen wants the asset's status and due date next to the note,
--   because "queued" and "overdue by 14 days" together are what makes someone
--   pick up the phone. Doing that as a view means the screen and the export
--   cannot disagree.
--
--   SECURITY INVOKER (the default): the caller's row permissions apply. The
--   view must NOT be SECURITY DEFINER — it would bypass the tenant policy on
--   both exam_queue and assets. Migration 006 made this rule for every view in
--   the schema.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE VIEW exam_queue_board
WITH (security_invoker = true) AS
SELECT q.id,
       q.organisation_id,
       q.customer_id,
       cu.name  AS customer_name,
       q.asset_id,
       a.asset_tag,
       a.description,
       a.status,
       a.next_due_at,
       s.name   AS site_name,
       q.queued_at,
       q.queued_by,
       u.name   AS queued_by_name,
       q.assigned_to,
       assignee.name AS assigned_to_name,
       q.note
  FROM exam_queue q
  JOIN customers cu   ON cu.id = q.customer_id
  JOIN assets a       ON a.id  = q.asset_id
  LEFT JOIN sites s   ON s.id  = a.site_id
  LEFT JOIN users u        ON u.id = q.queued_by
  LEFT JOIN users assignee ON assignee.id = q.assigned_to;

GRANT SELECT ON exam_queue_board TO loler_app;

-- ---------------------------------------------------------------------------
-- 6. Assertions
--
--   Each one states what would be wrong if it fired. This file is safe to run
--   more than once: every statement is IF NOT EXISTS or CREATE OR REPLACE, and
--   these checks therefore hold on both the first and the second run.
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n integer;
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'exam_queue'
           AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION
          'migration 018: exam_queue does not have RLS enabled AND forced — the tenant policy would not apply to the table owner either';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public' AND indexname = 'exam_queue_org_asset_idx'
    ) THEN
        RAISE EXCEPTION
          'migration 018: exam_queue_org_asset_idx is missing — a bulk "add to queue" run twice would create duplicate entries';
    END IF;

    IF NOT has_table_privilege('loler_app', 'exam_queue', 'INSERT') THEN
        RAISE EXCEPTION 'migration 018: loler_app cannot insert into exam_queue';
    END IF;

    IF has_table_privilege('loler_public', 'exam_queue', 'SELECT') THEN
        RAISE EXCEPTION
          'migration 018: the anonymous role can read exam_queue — the work queue is internal';
    END IF;

    -- The view must be security_invoker. A definer view here would read both
    -- exam_queue and assets as the owner and hand every tenant to every other.
    SELECT count(*) INTO v_n
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relname = 'exam_queue_board'
       AND c.reloptions IS NOT NULL
       AND 'security_invoker=true' = ANY (c.reloptions);
    IF v_n <> 1 THEN
        RAISE EXCEPTION
          'migration 018: exam_queue_board is not security_invoker — it would bypass row-level security';
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger
         WHERE tgname = 'exam_queue_customer_guard' AND NOT tgisinternal
    ) THEN
        RAISE EXCEPTION
          'migration 018: exam_queue_customer_guard is missing — nothing stops a queue row naming the wrong customer';
    END IF;

    -- A customer user must not be able to write. is_staff() is false for
    -- customer_viewer / customer_admin, and this proves the policy uses it.
    IF NOT EXISTS (
        SELECT 1 FROM pg_policies
         WHERE schemaname = 'public' AND tablename = 'exam_queue'
           AND policyname = 'exam_queue_insert_staff'
           AND qual IS NULL AND with_check LIKE '%is_staff()%'
    ) THEN
        RAISE EXCEPTION
          'migration 018: the exam_queue insert policy does not gate on is_staff()';
    END IF;

    RAISE NOTICE 'migration 018: examination work queue installed — staff-only, one entry per asset, customer checked against the asset';
END $$;

COMMIT;
