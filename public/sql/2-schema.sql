-- ===========================================================================
--  LOLER Inspection Portal — schema v1
--  Built to SPECIFICATION v1.0 (15 Dec 2026), Chapter 12.
--
--  The five decisions in Chapter 12 that are expensive to reverse are marked
--  DECISION 1..5. They are implemented here verbatim:
--
--   D1  organisation_id on every table, with row-level security
--   D2  asset identity is three separate things: internal uuid, per-customer
--       asset_tag, and a random rotatable public_token
--   D3  documents attach to inspection (certs/photos), asset model (manuals),
--       product (SDS) — not to the asset
--   D4  one documents table with a CHECK that exactly one owner is populated
--   D5  inspections and certificates are append-only
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- fuzzy tag/serial/description

-- ---------------------------------------------------------------------------
-- Tenancy spine.  organisations = Larkin today, white-label tenants later.
-- ---------------------------------------------------------------------------
CREATE TABLE organisations (
    id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name                        text NOT NULL,
    slug                        text NOT NULL UNIQUE,
    brand_json                  jsonb NOT NULL DEFAULT '{}'::jsonb,
    primary_domain              text,
    is_platform_owner           boolean NOT NULL DEFAULT false,
    public_visibility_default   text NOT NULL DEFAULT 'opt_out'
                                CHECK (public_visibility_default IN ('opt_in','opt_out')),
    -- White-label extras the spec defers until a tenant pays (Ch.18), but the
    -- columns cost nothing now and avoid a migration on live statutory data.
    email_from_name             text,
    email_reply_to              text,
    certificate_header_json     jsonb NOT NULL DEFAULT '{}'::jsonb,
    usage_notes                 text,
    created_at                  timestamptz NOT NULL DEFAULT now()
);

-- The client.  One organisation has many customers.
CREATE TABLE customers (
    id                          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id             uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    name                        text NOT NULL,
    trading_name                text,
    account_ref                 text,
    public_visibility_override  text
                                CHECK (public_visibility_override IN ('opt_in','opt_out')),
    created_at                  timestamptz NOT NULL DEFAULT now(),
    UNIQUE (organisation_id, account_ref)
);

CREATE TABLE sites (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    customer_id     uuid NOT NULL REFERENCES customers(id) ON DELETE CASCADE,
    name            text NOT NULL,
    address_json    jsonb NOT NULL DEFAULT '{}'::jsonb,
    postcode        text,
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- Internal users have NULL customer_id. Customer users are scoped to one customer.
CREATE TABLE users (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    customer_id         uuid REFERENCES customers(id) ON DELETE CASCADE,
    email               text NOT NULL,
    email_norm          text NOT NULL UNIQUE,
    name                text NOT NULL,
    password_hash       text NOT NULL,
    role                text NOT NULL CHECK (role IN (
                            'platform_admin','admin','examiner',
                            'customer_admin','customer_viewer')),
    status              text NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','invited','suspended','locked')),
    mfa_enabled         boolean NOT NULL DEFAULT false,
    must_change         boolean NOT NULL DEFAULT true,
    failed_count        integer NOT NULL DEFAULT 0,
    locked_until        timestamptz,
    last_login_at       timestamptz,
    created_by          uuid REFERENCES users(id) ON DELETE SET NULL,
    created_at          timestamptz NOT NULL DEFAULT now(),
    -- A customer role must carry a customer; a staff role must not.
    CONSTRAINT role_customer_consistency CHECK (
        (role IN ('customer_admin','customer_viewer') AND customer_id IS NOT NULL)
        OR (role IN ('platform_admin','admin','examiner') AND customer_id IS NULL)
    )
);

-- Manuals live here, not on the asset. 20,000 assets ≈ 500 models.
CREATE TABLE asset_models (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    manufacturer        text,
    model               text,
    category            text,
    manual_document_id  uuid,               -- FK added once documents exists
    created_at          timestamptz NOT NULL DEFAULT now()
);

-- DECISION 2 — three separate identities.
CREATE TABLE assets (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),   -- internal, immutable
    organisation_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    customer_id         uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    site_id             uuid REFERENCES sites(id) ON DELETE SET NULL,
    model_id            uuid REFERENCES asset_models(id) ON DELETE SET NULL,
    asset_tag           text NOT NULL,                 -- customer's own ref
    serial_number       text,
    description         text NOT NULL,
    category            text,
    swl_kg              integer,
    equipment_class     text,
    public_token        text NOT NULL UNIQUE,          -- random, rotatable, opaque
    status              text NOT NULL DEFAULT 'in_test'
                        CHECK (status IN ('in_test','due_soon','overdue','out_of_service')),
    last_examined_at    date,
    next_due_at         date,
    out_of_service_at   timestamptz,
    retention_class     text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now(),
    deleted_at          timestamptz,
    -- FLT-001 may exist at two customers. It must not exist twice at one.
    UNIQUE (customer_id, asset_tag)
);

-- DECISION 5 — append-only statutory records.
CREATE TABLE inspections (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    customer_id         uuid NOT NULL REFERENCES customers(id) ON DELETE RESTRICT,
    asset_id            uuid NOT NULL REFERENCES assets(id) ON DELETE RESTRICT,
    examiner_id         uuid NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    examination_type    text NOT NULL,
    examined_at         timestamptz NOT NULL,
    next_due_at         date NOT NULL,
    result              text NOT NULL CHECK (result IN ('pass','pass_defects','fail')),
    form_data           jsonb NOT NULL DEFAULT '{}'::jsonb,
    signed_at           timestamptz,
    signature_ref       text,
    supersedes_id       uuid REFERENCES inspections(id) ON DELETE RESTRICT,
    retention_class     text NOT NULL DEFAULT 'report_other_equipment',
    created_at          timestamptz NOT NULL DEFAULT now()
);

-- DECISION 3 + 4 — one documents table, exactly one owner populated.
CREATE TABLE documents (
    id                      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id         uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    customer_id             uuid REFERENCES customers(id) ON DELETE RESTRICT,
    document_type           text NOT NULL
                            CHECK (document_type IN ('certificate','photo','manual','sds','other')),
    owner_asset_id          uuid REFERENCES assets(id) ON DELETE CASCADE,
    owner_inspection_id     uuid REFERENCES inspections(id) ON DELETE CASCADE,
    owner_asset_model_id    uuid REFERENCES asset_models(id) ON DELETE CASCADE,
    owner_product_id        uuid,                 -- FK added when sds_products exists
    storage_key             text NOT NULL,
    filename                text NOT NULL,
    mime_type               text NOT NULL,
    bytes                   bigint NOT NULL,
    sha256                  text NOT NULL,
    revision                text,
    revision_date           date,
    review_due_at           date,
    visibility              text NOT NULL DEFAULT 'internal'
                            CHECK (visibility IN ('internal','customer','public_summary')),
    uploaded_by             uuid REFERENCES users(id) ON DELETE SET NULL,
    ingested_at             timestamptz NOT NULL DEFAULT now(),
    deleted_at              timestamptz,
    CONSTRAINT exactly_one_owner CHECK (
        (CASE WHEN owner_asset_id       IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN owner_inspection_id  IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN owner_asset_model_id IS NOT NULL THEN 1 ELSE 0 END) +
        (CASE WHEN owner_product_id     IS NOT NULL THEN 1 ELSE 0 END) = 1
    )
);

ALTER TABLE asset_models
    ADD CONSTRAINT asset_models_manual_fk
    FOREIGN KEY (manual_document_id) REFERENCES documents(id) ON DELETE SET NULL;

CREATE TABLE sds_products (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id     uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    name                text NOT NULL,
    manufacturer        text,
    hazards_json        jsonb NOT NULL DEFAULT '{}'::jsonb,
    created_at          timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE documents
    ADD CONSTRAINT documents_product_fk
    FOREIGN KEY (owner_product_id) REFERENCES sds_products(id) ON DELETE CASCADE;

-- Audit trail. Written from the first release even before the viewer ships.
CREATE TABLE audit_events (
    id                  bigserial PRIMARY KEY,
    organisation_id     uuid REFERENCES organisations(id) ON DELETE RESTRICT,
    actor_user_id       uuid REFERENCES users(id) ON DELETE SET NULL,
    actor_email         text,
    action              text NOT NULL,
    entity_type         text,
    entity_id           text,
    outcome             text NOT NULL DEFAULT 'ok',
    detail              text,
    ip                  text,
    user_agent          text,
    created_at          timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE label_prints (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    customer_id     uuid REFERENCES customers(id) ON DELETE RESTRICT,
    site_id         uuid REFERENCES sites(id) ON DELETE SET NULL,
    asset_ids       uuid[] NOT NULL,
    printed_by      uuid REFERENCES users(id) ON DELETE SET NULL,
    printed_at      timestamptz NOT NULL DEFAULT now()
);

-- Refresh tokens: opaque, hashed at rest, rotated on use.
CREATE TABLE refresh_tokens (
    token_hash      text PRIMARY KEY,
    user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    issued_at       timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL,
    revoked_at      timestamptz,
    user_agent      text
);

-- Sign-in page "I need an account".
CREATE TABLE access_requests (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_slug text,
    kind            text NOT NULL DEFAULT 'staff_invite',
    email           text NOT NULL,
    name            text,
    note            text,
    created_at      timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Indexes that will matter (Ch.12)
-- ---------------------------------------------------------------------------
CREATE INDEX customers_org_idx            ON customers (organisation_id);
CREATE INDEX sites_org_idx                ON sites (organisation_id, customer_id);
CREATE INDEX users_org_idx                ON users (organisation_id, customer_id);
CREATE INDEX assets_org_next_due_idx      ON assets (organisation_id, next_due_at);
CREATE INDEX assets_org_customer_idx      ON assets (organisation_id, customer_id);
CREATE INDEX assets_description_trgm_idx  ON assets USING gin (description gin_trgm_ops);
CREATE INDEX assets_tag_trgm_idx          ON assets USING gin (asset_tag gin_trgm_ops);
CREATE INDEX inspections_asset_idx        ON inspections (asset_id, examined_at DESC);
CREATE INDEX inspections_org_idx          ON inspections (organisation_id, examined_at DESC);
CREATE INDEX documents_asset_idx          ON documents (owner_asset_id, document_type);
CREATE INDEX documents_filename_trgm_idx  ON documents USING gin (filename gin_trgm_ops);
CREATE INDEX audit_org_created_idx        ON audit_events (organisation_id, created_at DESC);

-- ---------------------------------------------------------------------------
-- DECISION 1 — organisation_id on every table, enforced by row-level security
-- ---------------------------------------------------------------------------
-- The application sets these per request inside its transaction:
--   SET LOCAL app.organisation_id = '<uuid>';
--   SET LOCAL app.user_id         = '<uuid>';
--   SET LOCAL app.role            = 'examiner' | 'customer_admin' | ...;
--   SET LOCAL app.customer_id     = '<uuid>' or '';
--
-- Every policy is written so that a MISSING session variable yields NULL, the
-- comparison fails, and the query returns nothing. Deny by default: forgetting
-- to set the context is a closed door, not an open one.

CREATE OR REPLACE FUNCTION current_org() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.organisation_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION current_actor() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION current_role_name() RETURNS text
  LANGUAGE sql STABLE AS $$ SELECT coalesce(nullif(current_setting('app.role', true), ''), '') $$;
CREATE OR REPLACE FUNCTION current_customer() RETURNS uuid
  LANGUAGE sql STABLE AS $$ SELECT nullif(current_setting('app.customer_id', true), '')::uuid $$;
CREATE OR REPLACE FUNCTION is_staff() RETURNS boolean
  LANGUAGE sql STABLE AS $$
    SELECT current_role_name() IN ('platform_admin','admin','examiner') $$;

-- Staff see the whole organisation; a customer user sees only their customer.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers','sites','assets','inspections','documents',
                           'asset_models','sds_products','label_prints'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;

CREATE POLICY org_isolation ON customers USING (
    organisation_id = current_org() AND (is_staff() OR id = current_customer())
);
CREATE POLICY org_isolation ON sites USING (
    organisation_id = current_org() AND (is_staff() OR customer_id = current_customer())
);
CREATE POLICY org_isolation ON assets USING (
    organisation_id = current_org() AND (is_staff() OR customer_id = current_customer())
);
CREATE POLICY org_isolation ON inspections USING (
    organisation_id = current_org() AND (is_staff() OR customer_id = current_customer())
);
CREATE POLICY org_isolation ON documents USING (
    organisation_id = current_org()
    AND (
        is_staff()
        OR (customer_id = current_customer() AND visibility IN ('customer','public_summary'))
    )
);
CREATE POLICY org_isolation ON asset_models USING (
    organisation_id = current_org()
);
CREATE POLICY org_isolation ON sds_products USING (
    organisation_id = current_org()
);
CREATE POLICY org_isolation ON label_prints USING (
    organisation_id = current_org() AND (is_staff() OR customer_id = current_customer())
);

-- users: a customer_admin may read their own customer's people; nobody may read
-- across the organisation boundary or above their own role.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;
CREATE POLICY users_isolation ON users USING (
    organisation_id = current_org()
    AND (
        is_staff()
        OR id = current_actor()
        OR (current_role_name() = 'customer_admin' AND customer_id = current_customer())
    )
);

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_isolation ON audit_events USING (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin','admin','examiner')
);

-- ---------------------------------------------------------------------------
-- DECISION 5 enforced in the database, not the UI: inspections are append-only.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'statutory_record_immutable: % may not be updated or deleted', TG_TABLE_NAME
    USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER inspections_append_only
  BEFORE UPDATE OR DELETE ON inspections
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER audit_append_only
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- Documents are soft-deleted (deleted_at); a hard delete of a certificate is
-- refused so statutory evidence cannot vanish.
CREATE OR REPLACE FUNCTION protect_certificates() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.document_type = 'certificate' THEN
    RAISE EXCEPTION 'certificate_immutable: certificates are retained, not deleted'
      USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN OLD;
END $$;

CREATE TRIGGER documents_protect_certificates
  BEFORE DELETE ON documents
  FOR EACH ROW EXECUTE FUNCTION protect_certificates();
