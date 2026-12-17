-- ===========================================================================
--  Migration 002 — the two decisions taken at sign-off
--
--   1. A certificate may be ISSUED OFFLINE and queued. When the device is
--      back on data the examination uploads FOR APPROVAL, and is not a
--      certificate until a reviewer approves it.
--
--   2. Public visibility is OPTIONAL and an ADMINISTRATOR enables or disables
--      it per customer. Nobody else.
--
--  Both are additive. Nothing in migration 001 is rewritten, because
--  inspections and audit_events are append-only (Ch.12 D5).
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. Offline issuance -> upload for approval
-- ---------------------------------------------------------------------------
-- An examination captured in a basement is complete and signed, but it is not
-- yet a certificate. `certificate_state` carries that distinction without
-- touching the append-only inspection row: it lives on a separate, also
-- append-only, review ledger. The inspection itself never mutates.

-- Idempotency: a device that syncs the same examination twice (retry after a
-- dropped response) must not create two statutory records. This is the key the
-- client generates before it goes offline.
ALTER TABLE inspections ADD COLUMN client_uuid text;
CREATE UNIQUE INDEX inspections_client_uuid_idx
    ON inspections (organisation_id, client_uuid)
    WHERE client_uuid IS NOT NULL;

-- How the record arrived, so the queue can be audited and a stuck device found.
ALTER TABLE inspections ADD COLUMN origin text NOT NULL DEFAULT 'online'
    CHECK (origin IN ('online','offline_queue'));
ALTER TABLE inspections ADD COLUMN captured_at timestamptz;   -- when the examiner
                                                              -- finished, on device

-- Append-only review ledger. A record is in exactly one state at a time, and
-- the latest decision wins, so a certificate cannot be silently un-approved.
CREATE TABLE inspection_reviews (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    inspection_id   uuid NOT NULL REFERENCES inspections(id) ON DELETE RESTRICT,
    reviewer_id     uuid REFERENCES users(id) ON DELETE SET NULL,
    decision        text NOT NULL CHECK (decision IN ('approved','returned')),
    note            text,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX inspection_reviews_inspection_idx
    ON inspection_reviews (inspection_id, created_at DESC);

ALTER TABLE inspection_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE inspection_reviews FORCE ROW LEVEL SECURITY;
CREATE POLICY org_isolation ON inspection_reviews USING (
    organisation_id = current_org() AND is_staff()
);

CREATE TRIGGER inspection_reviews_append_only
  BEFORE UPDATE OR DELETE ON inspection_reviews
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- The certificate state is DERIVED, never stored as a mutable column:
--   no review          -> 'awaiting_approval'
--   latest = approved  -> 'issued'
--   latest = returned  -> 'returned'
CREATE OR REPLACE VIEW inspection_certificate_state AS
SELECT
    i.id                              AS inspection_id,
    i.organisation_id,
    i.customer_id,
    i.asset_id,
    CASE r.decision
        WHEN 'approved' THEN 'issued'
        WHEN 'returned' THEN 'returned'
        ELSE 'awaiting_approval'
    END                               AS certificate_state,
    r.created_at                      AS decided_at,
    r.reviewer_id,
    r.note                            AS review_note
FROM inspections i
LEFT JOIN LATERAL (
    SELECT decision, created_at, reviewer_id, note
    FROM inspection_reviews ir
    WHERE ir.inspection_id = i.id
    ORDER BY ir.created_at DESC
    LIMIT 1
) r ON true;

-- ---------------------------------------------------------------------------
-- 2. Public visibility: optional, administrator-controlled, per customer
-- ---------------------------------------------------------------------------
-- The column already exists (migration 001). What was missing is the rule that
-- ONLY an administrator may change it. Enforced in the database, because
-- hiding the control in the UI is not authorisation (Ch.13).

CREATE OR REPLACE FUNCTION guard_public_visibility() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.public_visibility_override IS DISTINCT FROM OLD.public_visibility_override THEN
        -- A customer user may never change their own visibility, and an
        -- examiner may not either. Administrators and above only.
        IF current_role_name() NOT IN ('platform_admin','admin') THEN
            RAISE EXCEPTION
              'public_visibility_admin_only: only an administrator may change '
              'a customer''s public visibility'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        -- Audit it, because it is a contractual statement about a client's kit.
        INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                  entity_type, entity_id, detail)
        VALUES (NEW.organisation_id, current_actor(),
                'customer.public_visibility', 'customer', NEW.id::text,
                coalesce(OLD.public_visibility_override,'inherit') || ' -> '
                || coalesce(NEW.public_visibility_override,'inherit'));
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER customers_guard_public_visibility
  BEFORE UPDATE ON customers
  FOR EACH ROW EXECUTE FUNCTION guard_public_visibility();

-- Effective visibility for an asset, combining the customer override with the
-- organisation default. The public endpoint will read THIS and nothing else.
CREATE OR REPLACE VIEW asset_public_visibility AS
SELECT
    a.id                AS asset_id,
    a.organisation_id,
    a.customer_id,
    a.public_token,
    coalesce(c.public_visibility_override, o.public_visibility_default) AS visibility
FROM assets a
JOIN customers c     ON c.id = a.customer_id
JOIN organisations o ON o.id = a.organisation_id;

-- ---------------------------------------------------------------------------
-- 3. Cookie sessions for the web app
-- ---------------------------------------------------------------------------
CREATE TABLE web_sessions (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash      text NOT NULL UNIQUE,
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    created_at      timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL,
    revoked_at      timestamptz,
    ip              text,
    user_agent      text
);
CREATE INDEX web_sessions_user_idx ON web_sessions (user_id);
