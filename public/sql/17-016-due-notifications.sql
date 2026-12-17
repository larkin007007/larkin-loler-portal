-- ===========================================================================
-- 016 — the examination due ladder
--
-- Asked for by Larkin, 17 Dec 2026:
--
--   "for coming due 30 days for overdue 7, 14 and 21 notifications."
--
-- Which is the spec's Ch.9 "examination due reminder — the commercial heartbeat
-- of the product" and "overdue escalation", with the thresholds spelled out:
--
--   coming due   30 days before next_due_at          one reminder
--   overdue      7 days  after next_due_at            first escalation
--   overdue      14 days after next_due_at            second escalation
--   overdue      21 days after next_due_at            third escalation
--
-- WHAT THIS MIGRATION DOES, AND WHAT IT DELIBERATELY DOES NOT
--
--   DOES:  stores the ladder as DATA (a table, not four hard-coded numbers in
--          a cron job), and a log of what has been sent (so a retry, a
--          redeployment or a double-scheduled job cannot email a customer
--          twice for the same rung).
--
--   DOES NOT: send anything. No SMTP, no Resend key, no scheduler. Larkin, 17
--          Dec: "email will be setup but not tonight." So the ladder is ready
--          and the board reads it; the send is a later, separate step that
--          reads `notification_ladder` and writes `due_notifications`.
--
-- WHY A TABLE AND NOT A CONSTANT IN THE CODE
--
--   The thresholds are a commercial decision, not a fact about the schema. A
--   tenant that inspects six-monthly lifting gear and a tenant that inspects
--   annual MEWPs do not want the same chase cadence, and Larkin will tune
--   these numbers the first time they see them on real data. A table means
--   that is an UPDATE, not a deploy.
--
-- WHY THE LOG IS KEYED ON (asset, rung)
--
--   Idempotency. The one thing a reminder system must never do is tell a
--   customer twice that their gear is overdue. The UNIQUE constraint below makes
--   a second send for the same asset and the same rung impossible at the
--   database, so a retry after a crash halfway through a batch is safe: the
--   rows already sent are refused and the unsent ones go out.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The ladder
--
--    `offset_days` is signed:
--       negative = before the due date   (a reminder)
--       positive = after  the due date   (an escalation)
--    `rung` is a stable name used in the log and in the email template, so
--    renaming a threshold never rewrites history.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS notification_ladder (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid REFERENCES organisations(id) ON DELETE CASCADE,
    -- NULL organisation = the platform default every tenant inherits.
    rung            text NOT NULL,
    offset_days     integer NOT NULL,
    kind            text NOT NULL CHECK (kind IN ('coming_due','overdue')),
    subject         text NOT NULL,
    severity        text NOT NULL DEFAULT 'info'
                    CHECK (severity IN ('info','warn','critical')),
    enabled         boolean NOT NULL DEFAULT true,
    created_at      timestamptz NOT NULL DEFAULT now(),
    -- A rung name is unique per organisation.
    UNIQUE (organisation_id, rung)
);

-- ...but that constraint does NOT make the platform defaults unique, because in
-- SQL two NULLs are never equal: (NULL,'overdue_7') inserted twice is two rows,
-- and ON CONFLICT (organisation_id, rung) never fires. The only construct that
-- says "unique where the tenant is the platform itself" is a partial index.
-- Without this, re-running 016 doubles the ladder and the org inherits 8 rungs.
--
-- Clear out any duplicates an earlier run of 016 may have left behind, keeping
-- the oldest row of each pair, then enforce it.
DELETE FROM notification_ladder a
 USING notification_ladder b
 WHERE a.organisation_id IS NULL
   AND b.organisation_id IS NULL
   AND a.rung = b.rung
   AND a.ctid < b.ctid;

CREATE UNIQUE INDEX IF NOT EXISTS notification_ladder_platform_rung_idx
    ON notification_ladder (rung) WHERE organisation_id IS NULL;

COMMENT ON TABLE notification_ladder IS
  'The chase cadence: one row per rung. negative offset_days = a reminder '
  'before next_due_at; positive = an escalation after it. NULL organisation_id '
  'is the platform default.';

-- The four rungs Larkin asked for on 17 Dec 2026.
-- Conflict target is the partial index, not the table constraint: the seed rows
-- have a NULL organisation_id, which the table constraint cannot see as a clash.
INSERT INTO notification_ladder (organisation_id, rung, offset_days, kind, subject, severity)
VALUES
  (NULL, 'coming_due_30', -30, 'coming_due',
   'Examination due in 30 days', 'info'),
  (NULL, 'overdue_7',       7, 'overdue',
   'Examination overdue by 7 days', 'warn'),
  (NULL, 'overdue_14',     14, 'overdue',
   'Examination overdue by 14 days', 'warn'),
  (NULL, 'overdue_21',     21, 'overdue',
   'Examination overdue by 21 days — do not use this equipment', 'critical')
ON CONFLICT (rung) WHERE organisation_id IS NULL DO NOTHING;

-- ---------------------------------------------------------------------------
-- 2. What has been sent
--
--    Keyed on the asset and the rung, NOT on a date: "has this asset had its
--    7-day overdue notice?" is the question, and the answer must not change
--    because the job ran at 23:59 one day and 00:01 the next.
--
--    When the asset is re-examined its next_due_at moves, so the same rung
--    becomes true again on the new cycle. `cycle_due_at` records WHICH due date
--    the notice was about: the pair (asset, rung, cycle_due_at) is what is
--    unique, so a fresh examination legitimately starts a fresh ladder.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS due_notifications (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    customer_id     uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    asset_id        uuid NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
    rung            text NOT NULL,
    cycle_due_at    date NOT NULL,
    offset_days     integer NOT NULL,
    recipient_email text,
    sent_at         timestamptz NOT NULL DEFAULT now(),
    outcome         text NOT NULL DEFAULT 'sent'
                    CHECK (outcome IN ('sent','failed','skipped')),
    detail          text,
    UNIQUE (asset_id, rung, cycle_due_at)
);

COMMENT ON TABLE due_notifications IS
  'One row per notice sent. UNIQUE (asset_id, rung, cycle_due_at) is the '
  'idempotency guard: a retry or a double-scheduled job cannot email the same '
  'customer twice about the same due date.';

CREATE INDEX IF NOT EXISTS due_notifications_org_idx
    ON due_notifications (organisation_id, sent_at DESC);

-- ---------------------------------------------------------------------------
-- 3. What is due, and what it is owed
--
--    The board and the sender both need the same answer to "which assets have
--    crossed a rung and have not been told yet?" — so it is one function, not
--    two copies of the arithmetic in two places.
--
--    ONE RUNG PER ASSET. An asset 14 days overdue has crossed the 7-day rung
--    and the 14-day rung; it must still get ONE email, and it must be the 14-day
--    one. So the ladder is ranked and only the highest applicable rung is
--    returned. Without this, the first run after a weekend would send a
--    customer three emails about the same piece of kit, which is how a
--    reminder system gets filtered into spam and then ignored.
--
--    SECURITY INVOKER on purpose: the caller is loler_app inside a tenant
--    transaction, so RLS on assets/due_notifications does the scoping. A
--    SECURITY DEFINER here would have to be trusted not to leak, for no gain.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION due_rung_status(p_organisation_id uuid)
RETURNS TABLE (
    asset_id        uuid,
    asset_tag       text,
    description     text,
    customer_id     uuid,
    customer_name   text,
    site_name       text,
    status          text,
    next_due_at     date,
    days_to_due     integer,
    rung            text,
    kind            text,
    severity        text,
    subject         text,
    already_notified boolean
)
LANGUAGE sql
STABLE
AS $$
    WITH ladder AS (
        -- A tenant rung overrides a default of the same name.
        SELECT coalesce(t.rung, d.rung) AS rung,
               coalesce(t.offset_days, d.offset_days) AS offset_days,
               coalesce(t.kind, d.kind) AS kind,
               coalesce(t.severity, d.severity) AS severity,
               coalesce(t.subject, d.subject) AS subject
          FROM notification_ladder d
          LEFT JOIN notification_ladder t
                 ON t.rung = d.rung
                AND t.organisation_id = p_organisation_id
         WHERE d.organisation_id IS NULL
           AND d.enabled
           AND coalesce(t.enabled, true)
    ),
    reached AS (
        SELECT a.id, a.asset_tag, a.description, a.customer_id,
               cu.name AS customer_name, s.name AS site_name,
               a.status, a.next_due_at,
               (a.next_due_at - current_date) AS days_to_due,
               l.rung, l.kind, l.severity, l.subject,
               -- the most advanced rung that has been reached: highest
               -- offset_days first (21 beats 14 beats 7; -30 is the reminder).
               row_number() OVER (
                   PARTITION BY a.id
                   ORDER BY (CASE WHEN l.offset_days > 0 THEN 1 ELSE 0 END) DESC,
                            abs(l.offset_days) DESC
               ) AS rank
          FROM assets a
          JOIN customers cu ON cu.id = a.customer_id
          LEFT JOIN sites s ON s.id = a.site_id
          CROSS JOIN ladder l
         WHERE a.organisation_id = p_organisation_id
           AND a.deleted_at IS NULL
           AND a.next_due_at IS NOT NULL
           AND a.status <> 'out_of_service'
           -- the rung is reached when today has crossed its offset and has not
           -- gone more than one rung beyond it, so a 300-day-overdue asset does
           -- not re-fire every escalation every night for ever.
           AND (a.next_due_at - current_date) <= -l.offset_days
           AND (a.next_due_at - current_date) >  -(l.offset_days) - 30
    )
    SELECT r.id,
           r.asset_tag,
           r.description,
           r.customer_id,
           r.customer_name,
           r.site_name,
           r.status,
           r.next_due_at,
           r.days_to_due,
           r.rung,
           r.kind,
           r.severity,
           r.subject,
           EXISTS (SELECT 1 FROM due_notifications n
                    WHERE n.asset_id = r.id
                      AND n.rung = r.rung
                      AND n.cycle_due_at = r.next_due_at
                      AND n.outcome = 'sent') AS already_notified
      FROM reached r
     WHERE r.rank = 1;
$$;

COMMENT ON FUNCTION due_rung_status(uuid) IS
  'The single most advanced ladder rung each asset has reached — one email per '
  'asset per run. Signed offset: negative = before the due date. The 30-day '
  'window bounds a long-overdue asset to the rungs it is actually inside.';

REVOKE ALL ON FUNCTION due_rung_status(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION due_rung_status(uuid) TO loler_app;

-- ---------------------------------------------------------------------------
-- 4. Row-level security
--
--    Both tables are tenant-scoped like every other. notification_ladder also
--    carries the platform defaults (organisation_id IS NULL): every tenant reads
--    them (the ladder is inherited), no tenant may change them.
-- ---------------------------------------------------------------------------
ALTER TABLE notification_ladder ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification_ladder FORCE ROW LEVEL SECURITY;

-- A tenant must be able to READ its own rungs AND the platform defaults, because
-- due_rung_status() is SECURITY INVOKER and inherits the caller's row visibility.
-- If the defaults are hidden, the ladder CTE finds nothing and the board silently
-- reports "nothing due" for everybody. Read is therefore: mine, or the defaults.
-- Write stays strictly mine — a tenant cannot edit or disable the platform cadence.
DROP POLICY IF EXISTS notification_ladder_isolation ON notification_ladder;
CREATE POLICY notification_ladder_isolation ON notification_ladder
  FOR SELECT
  USING (organisation_id = current_org() OR organisation_id IS NULL);

DROP POLICY IF EXISTS notification_ladder_tenant_write ON notification_ladder;
CREATE POLICY notification_ladder_tenant_write ON notification_ladder
  FOR INSERT
  WITH CHECK (organisation_id = current_org()
              AND current_role_name() IN ('platform_admin','admin'));

DROP POLICY IF EXISTS notification_ladder_tenant_delete ON notification_ladder;
CREATE POLICY notification_ladder_tenant_delete ON notification_ladder
  FOR DELETE
  USING (organisation_id = current_org()
         AND current_role_name() IN ('platform_admin','admin'));

DROP POLICY IF EXISTS notification_ladder_admin_write ON notification_ladder;
CREATE POLICY notification_ladder_admin_write ON notification_ladder
  FOR UPDATE
  USING (organisation_id = current_org() AND current_role_name() IN ('platform_admin','admin'))
  WITH CHECK (organisation_id = current_org());

ALTER TABLE due_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE due_notifications FORCE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS due_notifications_isolation ON due_notifications;
CREATE POLICY due_notifications_isolation ON due_notifications
  USING (organisation_id = current_org())
  WITH CHECK (organisation_id = current_org());

GRANT SELECT, INSERT, DELETE ON notification_ladder TO loler_app;
GRANT SELECT, INSERT ON due_notifications TO loler_app;
-- The log is a record of what was sent. Nobody edits or deletes it.
REVOKE UPDATE, DELETE ON due_notifications FROM loler_app;
GRANT UPDATE ON notification_ladder TO loler_app;

-- ---------------------------------------------------------------------------
-- 5. Sequences (005's default privileges cover new tables, but be explicit)
-- ---------------------------------------------------------------------------
DO $$
DECLARE r record;
BEGIN
    FOR r IN
        SELECT c.relname
          FROM pg_class c
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public'
           AND c.relkind = 'S'
           AND c.relname LIKE ANY (ARRAY['%notification%'])
    LOOP
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE public.%I TO loler_app', r.relname);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n integer;
BEGIN
    SELECT count(*) INTO v_n FROM notification_ladder WHERE organisation_id IS NULL;
    IF v_n <> 4 THEN
        RAISE EXCEPTION
          'migration 016: expected 4 platform ladder rungs, found %', v_n;
    END IF;

    -- The partial unique index is what makes re-running this file safe: without
    -- it, the NULL-organisation seed rows duplicate and a tenant inherits 8 rungs.
    IF NOT EXISTS (SELECT 1 FROM pg_indexes
                    WHERE schemaname = 'public'
                      AND indexname = 'notification_ladder_platform_rung_idx') THEN
        RAISE EXCEPTION
          'migration 016: notification_ladder_platform_rung_idx is missing — a re-run would duplicate the platform ladder';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM notification_ladder
                    WHERE organisation_id IS NULL AND rung = 'coming_due_30'
                      AND offset_days = -30) THEN
        RAISE EXCEPTION 'migration 016: the 30-day coming-due rung is missing';
    END IF;

    SELECT count(*) INTO v_n FROM notification_ladder
     WHERE organisation_id IS NULL
       AND rung IN ('overdue_7','overdue_14','overdue_21')
       AND offset_days IN (7, 14, 21);
    IF v_n <> 3 THEN
        RAISE EXCEPTION 'migration 016: the 7/14/21 overdue escalations are incomplete';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = 'public' AND c.relname = 'due_notifications'
                      AND c.relrowsecurity AND c.relforcerowsecurity) THEN
        RAISE EXCEPTION 'migration 016: due_notifications does not have RLS enabled and forced';
    END IF;

    -- The idempotency guard must exist, or a retry emails twice.
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'due_notifications_asset_id_rung_cycle_due_at_key'
                       OR (conrelid = 'public.due_notifications'::regclass
                           AND contype = 'u')) THEN
        RAISE EXCEPTION 'migration 016: due_notifications has no UNIQUE guard against a second send';
    END IF;

    IF NOT has_function_privilege('loler_app', 'due_rung_status(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'migration 016: loler_app cannot execute due_rung_status()';
    END IF;

    IF has_function_privilege('loler_public', 'due_rung_status(uuid)', 'EXECUTE') THEN
        RAISE EXCEPTION 'migration 016: the anonymous role can execute due_rung_status()';
    END IF;

    RAISE NOTICE 'migration 016: due ladder installed — 30 days before, then 7/14/21 days overdue; nothing is sent until the mail transport is configured';
END $$;

COMMIT;
