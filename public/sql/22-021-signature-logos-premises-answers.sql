-- ===========================================================================
-- 021 — staff signatures, certificate logos, premises addresses, and the
--       examination's own answers
--
-- Asked for by Larkin, 22 Dec 2026:
--
--   "for staff add an area whereby they can either upload their signature or
--    draw it to be saved and used when approving certificates in the signature
--    area."
--
--   "LEEA logo and Larkin Logo on certificates should be uploadable somewhere
--    as they are not as they should look. (Give the owner in branding area
--    upload section for these logos)"
--
--   "Address of premises needs to be default to location of the asset with the
--    address of the customer and an option to change this - this would then
--    allow typing of new address on a new table with drop down of other
--    addresses already typed for quick selection. This list will expand forever
--    but will not be massive."
--
--   "Is this the first examination after installation or assembly at a new site
--    or location? - this needs to be changeable during test although default to
--    No. upon yes additional question ... with answer options Yes / No. again
--    during test the following need to be adjustable with defaults as shown
--    currently [the four defect/test rows]"
--
-- FOUR SEPARATE THINGS, ONE FILE, BECAUSE THEY ARE ONE PIECE OF WORK
--
--   PART 1  a signature per user — drawn on a canvas or uploaded as an image —
--           embedded in the "Signature:" box when they approve a certificate.
--   PART 2  two logo slots per organisation — the certificate header logo (the
--           company mark, top right) and the LEEA membership mark (top left) —
--           because both were being drawn by hand with a rectangle and a word,
--           and "they are not as they should look".
--   PART 3  premises_addresses — the list of "address of premises at which the
--           examination was made", typed once and then picked from, with the
--           asset's own site and the customer's address as the default.
--   PART 4  the columns the capture form needs to write its new answers into.
--           `inspections.report_answers` and `tests_carried_out` already exist
--           (migration 020); `premises_name` / `premises_address` do not,
--           because until now the premises came from the asset's site row.
--
-- ---------------------------------------------------------------------------
-- PART 1 — WHY THE SIGNATURE IS A KEY, NOT BYTES IN A COLUMN
--
--   Ch.14 rule 1: "Bytes never go in the database." A drawn signature is a PNG
--   of a few kilobytes and it would have been easy to put the base64 in a text
--   column. It is a file like the photographs, so it goes in the object store
--   and the row carries the key — the same shape as `documents.storage_key`.
--
--   Three columns, not one: the key, the mime type (pdf-lib needs to know
--   whether to embed the bytes as PNG or as JPEG — guessing from the bytes is
--   possible but storing what was sniffed on upload is what a record is for),
--   and when it was set, so the portal can say "last changed in March" rather
--   than silently printing a signature nobody remembers adding.
--
--   THE SIGNATURE IS SELF-SERVICE AND ONLY SELF-SERVICE. A signature is the
--   act of a named person; an administrator setting a colleague's signature for
--   them would be able to sign in their name. The RLS policy already permits a
--   user to update their own row (`users_update_admin` has `id =
--   current_actor()`), so what is missing is only the refusal — and that is
--   `users_guard_signature` below, which mirrors the density/theme rule in
--   migration 012 exactly.
--
-- ---------------------------------------------------------------------------
-- PART 2 — WHY THE LOGOS ARE COLUMNS AND NOT brand_json
--
--   brand_json has a CHECK (`brand_json_is_tenant_theme`, migration 012) that
--   whitelists its keys: brand, brand_ink, brand_secondary, logo_url, logo_alt,
--   wordmark. That check exists so a tenant cannot add a key the app does not
--   understand — a status colour by another name. Adding two more image keys to
--   it would mean widening the whitelist for the one table the security of the
--   whole white-label surface rests on.
--
--   So the two certificate marks get their own four columns. They are different
--   in kind from `logo_url` anyway: `logo_url` is a path the browser loads for
--   the side rail, while these are bytes pdf-lib embeds into a PDF, read from
--   the object store at issue time. Two different consumers, two different
--   columns, and no change to the whitelist.
--
--   WHAT HAPPENS WHEN A LOGO IS MISSING. Nothing fails. The certificate falls
--   back to what it draws today: a bordered LEEA box on the left and the
--   organisation name in a red lozenge on the right. A tenant that has not
--   uploaded a logo still gets a certificate, and it is still legible. That is
--   deliberate: a statutory report that cannot be issued because an image is
--   absent would be a worse fault than a plain mark.
--
-- ---------------------------------------------------------------------------
-- PART 3 — THE PREMISES ADDRESS LIST
--
--   "Address of premises at which the examination was made" is a box on the
--   statutory form. Until now it was printed from the asset's site row, which
--   means it was whatever the office typed when the asset was added — often
--   nothing, and never the address the examiner actually stood at.
--
--   The examiner needs to (a) get the asset's own location by default, (b) type
--   a different address when the machine is on hire to a third party, and
--   (c) not type the same address for the fifth time that week. So:
--
--     * `premises_addresses` is a per-organisation list. Not per customer,
--       because an address can be a yard with three customers' kit in it; but
--       `customer_id` is recorded when it is known, so the picker can put the
--       customer's own addresses first.
--     * A unique index on (organisation_id, md5(lower(btrim(address)))) so the
--       same address typed twice is one row. `ON CONFLICT DO NOTHING` in the
--       sync and then a SELECT — the same pattern the inspections sync uses for
--       idempotency, and for the same reason: a device that retries must not
--       create a second copy.
--     * The chosen address is SNAPSHOTTED onto the inspection
--       (`inspections.premises_address`). It is NOT a foreign key. A report is a
--       record of where the examiner was on the day; if the office corrects the
--       address in the list next year, this year's certificate must still say
--       what it said when it was signed. That is the same rule as every other
--       field on this form, and the reason the column holds text.
--
--   "This list will expand forever but will not be massive": one row per
--   distinct address, so a busy inspection body has hundreds, not millions. The
--   index is on organisation_id first, so the picker is an index scan on the
--   tenant regardless.
--
-- ---------------------------------------------------------------------------
-- PART 4 — THE ANSWERS THE FORM NOW ASKS
--
--   `report_answers` (jsonb) exists from migration 020 and was read by the
--   certificate but nothing ever wrote to it, so every report printed the
--   derived defaults. Now the capture form asks:
--
--     first_after_install   YES / NO, default NO  — "Is this the first
--                           examination after installation or assembly at a new
--                           site or location?"
--     installed_correctly   YES / NO / N/A, only meaningful when the above is
--                           YES — "has the equipment been installed correctly?"
--     within_6_months / within_12_months / exam_scheme / exceptional_circumstances
--                           from the examination type, as before.
--
--   The four defect-and-test rows — "Identification of any part found to have a
--   defect…", "Is the above a defect which is not yet but could become a
--   danger…", "Particulars of any repair…", "Particulars of any tests…" — are
--   free text and live in `form_data`, which is already a jsonb object on the
--   row, already read by src/lib/issue.ts, and needs no new column. The tests
--   row also writes `tests_carried_out`, which does exist.
--
--   No CHECK constrains the values of report_answers beyond "it is an object":
--   a report is a record of what was answered, and a constraint that refused a
--   future answer would be refusing to record an examination. The defaults the
--   user asked for ("defaults as shown currently") are the form's job, not the
--   database's.
--
-- Depends on: 002 (base tables), 012 (users guard, brand whitelist),
--             020 (report_answers, tests_carried_out, certificate_footer_json).
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. A signature per user — the key, the type, and when it was set
-- ---------------------------------------------------------------------------
ALTER TABLE users ADD COLUMN IF NOT EXISTS signature_key  text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signature_mime text;
ALTER TABLE users ADD COLUMN IF NOT EXISTS signature_at   timestamptz;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_signature_mime_shape;
ALTER TABLE users ADD  CONSTRAINT users_signature_mime_shape
  CHECK (signature_mime IS NULL OR signature_mime IN ('image/png', 'image/jpeg'));

-- A key with no type would be a signature the renderer cannot embed, and a
-- type with no key a promise with nothing behind it.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_signature_pair;
ALTER TABLE users ADD  CONSTRAINT users_signature_pair
  CHECK ((signature_key IS NULL) = (signature_mime IS NULL));

-- ---------------------------------------------------------------------------
-- 2. A signature may only be set by the person it belongs to
--
--   Migration 012 put the same rule on density and theme, and for the same
--   reason: a signature is not a permission and it is not a preference an
--   administrator should be able to set on someone's behalf. Unlike a theme,
--   getting this wrong is a forged statutory signature.
--
--   INSERT is refused a signature outright: a new account has none, and a
--   signature that arrives with the row is one somebody else wrote.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION users_guard_signature() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF NEW.signature_key IS NOT NULL
           OR NEW.signature_mime IS NOT NULL
           OR NEW.signature_at IS NOT NULL THEN
            RAISE EXCEPTION
              'users_self_service_only: a signature is added by the person it belongs to, not when the account is created'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
    END IF;

    IF (NEW.signature_key  IS DISTINCT FROM OLD.signature_key
        OR NEW.signature_mime IS DISTINCT FROM OLD.signature_mime
        OR NEW.signature_at   IS DISTINCT FROM OLD.signature_at)
       AND NEW.id IS DISTINCT FROM current_actor()
    THEN
        RAISE EXCEPTION
          'users_self_service_only: a signature may only be changed by the person it belongs to'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS users_guard_signature ON users;
CREATE TRIGGER users_guard_signature
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION users_guard_signature();

-- ---------------------------------------------------------------------------
-- 3. The two certificate logos, per organisation
--
--   certificate_logo_*  the company mark, top right of the report
--   leea_logo_*         the LEEA membership mark, top left of the report
--
--   Same three-slot shape as the signature: key, mime type, when. Written by
--   the Branding screen, which is already administrator-only three deep
--   (requireAdmin, organisations_write_admin, guard_organisation_writes).
-- ---------------------------------------------------------------------------
ALTER TABLE organisations ADD COLUMN IF NOT EXISTS certificate_logo_key  text;
ALTER TABLE organisations ADD COLUMN IF NOT EXISTS certificate_logo_mime text;
ALTER TABLE organisations ADD COLUMN IF NOT EXISTS leea_logo_key         text;
ALTER TABLE organisations ADD COLUMN IF NOT EXISTS leea_logo_mime        text;

ALTER TABLE organisations DROP CONSTRAINT IF EXISTS organisations_certificate_logo_mime_shape;
ALTER TABLE organisations ADD  CONSTRAINT organisations_certificate_logo_mime_shape
  CHECK (certificate_logo_mime IS NULL OR certificate_logo_mime IN ('image/png', 'image/jpeg'));

ALTER TABLE organisations DROP CONSTRAINT IF EXISTS organisations_leea_logo_mime_shape;
ALTER TABLE organisations ADD  CONSTRAINT organisations_leea_logo_mime_shape
  CHECK (leea_logo_mime IS NULL OR leea_logo_mime IN ('image/png', 'image/jpeg'));

ALTER TABLE organisations DROP CONSTRAINT IF EXISTS organisations_certificate_logo_pair;
ALTER TABLE organisations ADD  CONSTRAINT organisations_certificate_logo_pair
  CHECK ((certificate_logo_key IS NULL) = (certificate_logo_mime IS NULL));

ALTER TABLE organisations DROP CONSTRAINT IF EXISTS organisations_leea_logo_pair;
ALTER TABLE organisations ADD  CONSTRAINT organisations_leea_logo_pair
  CHECK ((leea_logo_key IS NULL) = (leea_logo_mime IS NULL));

-- `guard_organisation_writes` (migration 012) audits a FIXED list of column
-- names, so a logo change would move the row without an audit entry — the
-- one thing an administrator's change to what a statutory report looks like
-- must not do. Rather than re-declare that function (and risk dropping a rule
-- it enforces), a second AFTER trigger records just the two logo columns.
CREATE OR REPLACE FUNCTION audit_organisation_logos() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    v_changed text[] := ARRAY[]::text[];
BEGIN
    IF NEW.certificate_logo_key IS DISTINCT FROM OLD.certificate_logo_key THEN
        v_changed := array_append(v_changed, 'certificate_logo');
    END IF;
    IF NEW.leea_logo_key IS DISTINCT FROM OLD.leea_logo_key THEN
        v_changed := array_append(v_changed, 'leea_logo');
    END IF;

    IF array_length(v_changed, 1) IS NOT NULL THEN
        INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                  entity_type, entity_id, detail)
        VALUES (NEW.id, current_actor(), 'organisation.logo_changed',
                'organisation', NEW.id::text,
                'changed: ' || array_to_string(v_changed, ', '));
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS organisations_audit_logos ON organisations;
CREATE TRIGGER organisations_audit_logos
  AFTER UPDATE ON organisations
  FOR EACH ROW EXECUTE FUNCTION audit_organisation_logos();

-- ---------------------------------------------------------------------------
-- 4. premises_addresses — the list the examiner picks from
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS premises_addresses (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organisation_id uuid NOT NULL REFERENCES organisations(id) ON DELETE RESTRICT,
    -- Known when the address belongs to a customer's own site; NULL for a
    -- third-party yard. SET NULL rather than CASCADE: removing a customer must
    -- not delete the addresses its certificates quote.
    customer_id     uuid REFERENCES customers(id) ON DELETE SET NULL,
    -- A short handle for the dropdown, e.g. "Harbour Plant Hire — Depot Yard".
    name            text,
    -- The printed address, newlines and all. Not nullable: a row with no
    -- address is not an address.
    address         text NOT NULL,
    created_at      timestamptz NOT NULL DEFAULT now(),
    created_by      uuid REFERENCES users(id) ON DELETE SET NULL,
    last_used_at    timestamptz,

    CONSTRAINT premises_addresses_address_len
      CHECK (char_length(btrim(address)) BETWEEN 4 AND 400),
    CONSTRAINT premises_addresses_name_len
      CHECK (name IS NULL OR char_length(btrim(name)) BETWEEN 1 AND 120)
);

-- One row per distinct address per tenant. md5(lower(btrim(...))) so "Depot
-- Yard" and " depot yard" are the same address — the point of the list is that
-- typing it twice does not make two entries.
CREATE UNIQUE INDEX IF NOT EXISTS premises_addresses_org_address_idx
    ON premises_addresses (organisation_id, md5(lower(btrim(address))));

-- The picker's own order: this tenant's addresses, the customer's first.
CREATE INDEX IF NOT EXISTS premises_addresses_org_idx
    ON premises_addresses (organisation_id, customer_id, lower(coalesce(name, address)));

ALTER TABLE premises_addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE premises_addresses FORCE ROW LEVEL SECURITY;

-- Every staff role may read the list and add to it: the person typing a new
-- address is the examiner standing at it, mid-examination, and a picker they
-- cannot add to is a picker that stays empty. Only an administrator may edit or
-- delete one, because a wrong address that has been picked is a wrong address
-- on a certificate.
DROP POLICY IF EXISTS premises_addresses_select_staff ON premises_addresses;
CREATE POLICY premises_addresses_select_staff ON premises_addresses
  FOR SELECT
  USING (organisation_id = current_org() AND is_staff());

DROP POLICY IF EXISTS premises_addresses_insert_staff ON premises_addresses;
CREATE POLICY premises_addresses_insert_staff ON premises_addresses
  FOR INSERT
  WITH CHECK (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin', 'examiner')
  );

DROP POLICY IF EXISTS premises_addresses_update_admin ON premises_addresses;
CREATE POLICY premises_addresses_update_admin ON premises_addresses
  FOR UPDATE
  USING (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin')
  )
  WITH CHECK (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin')
  );

DROP POLICY IF EXISTS premises_addresses_delete_admin ON premises_addresses;
CREATE POLICY premises_addresses_delete_admin ON premises_addresses
  FOR DELETE
  USING (
    organisation_id = current_org()
    AND current_role_name() IN ('platform_admin', 'admin')
  );

GRANT SELECT, INSERT, UPDATE, DELETE ON premises_addresses TO loler_app;

-- ---------------------------------------------------------------------------
-- 5. The premises on the inspection itself — a snapshot, not a reference
--
--   Two text columns. `premises_address` is what the certificate prints; it is
--   copied from the chosen row (or typed) at capture time and never re-read
--   from the list, so correcting the list later cannot rewrite a report that
--   has already been signed. `premises_name` is the handle, kept so the report
--   can say where the machine was even when the address is one long line.
-- ---------------------------------------------------------------------------
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS premises_name    text;
ALTER TABLE inspections ADD COLUMN IF NOT EXISTS premises_address text;

-- ---------------------------------------------------------------------------
-- 6. Assertions — if any of these fires, the migration did not do its job
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n integer;
BEGIN
    -- The signature trio on users.
    SELECT count(*) INTO v_n
      FROM (VALUES ('signature_key'), ('signature_mime'), ('signature_at')) AS want(col)
     WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'users'
           AND a.attname = want.col AND NOT a.attisdropped
     );
    IF v_n > 0 THEN
        RAISE EXCEPTION
          'migration 021: % of the three signature columns are missing from users — a signature could not be stored', v_n;
    END IF;

    -- The two logo pairs on organisations.
    SELECT count(*) INTO v_n
      FROM (VALUES ('certificate_logo_key'), ('certificate_logo_mime'),
                   ('leea_logo_key'), ('leea_logo_mime')) AS want(col)
     WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'organisations'
           AND a.attname = want.col AND NOT a.attisdropped
     );
    IF v_n > 0 THEN
        RAISE EXCEPTION
          'migration 021: % of the four logo columns are missing from organisations — the certificate logos could not be uploaded', v_n;
    END IF;

    -- The premises snapshot on inspections.
    SELECT count(*) INTO v_n
      FROM (VALUES ('premises_name'), ('premises_address')) AS want(col)
     WHERE NOT EXISTS (
        SELECT 1 FROM pg_attribute a
          JOIN pg_class c ON c.oid = a.attrelid
          JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'inspections'
           AND a.attname = want.col AND NOT a.attisdropped
     );
    IF v_n > 0 THEN
        RAISE EXCEPTION
          'migration 021: % premises column(s) are missing from inspections — the address of premises could not be recorded', v_n;
    END IF;

    -- premises_addresses exists, with RLS on and forced. A list of addresses is
    -- tenant data; a table added without forced RLS would be the one table in
    -- the schema a tenant could read across.
    IF NOT EXISTS (
        SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'premises_addresses'
           AND c.relrowsecurity AND c.relforcerowsecurity
    ) THEN
        RAISE EXCEPTION
          'migration 021: premises_addresses is missing, or its RLS is not forced — addresses would be readable across tenants';
    END IF;

    -- The duplicate-address index. Without it the dropdown fills with the same
    -- address typed five times, which is the fault the table exists to prevent.
    IF NOT EXISTS (
        SELECT 1 FROM pg_indexes
         WHERE schemaname = 'public'
           AND indexname  = 'premises_addresses_org_address_idx'
    ) THEN
        RAISE EXCEPTION
          'migration 021: premises_addresses_org_address_idx is missing — the same address could be stored twice';
    END IF;

    -- Four policies: staff read and add, administrators edit and delete.
    SELECT count(*) INTO v_n FROM pg_policy
     WHERE polrelid = 'public.premises_addresses'::regclass;
    IF v_n <> 4 THEN
        RAISE EXCEPTION
          'migration 021: premises_addresses has % policies, expected 4 — an examiner would be refused a new address mid-examination', v_n;
    END IF;

    -- The app role must be able to use it at all.
    IF NOT has_table_privilege('loler_app', 'public.premises_addresses', 'SELECT, INSERT, UPDATE, DELETE') THEN
        RAISE EXCEPTION
          'migration 021: loler_app has no privilege on premises_addresses — the picker would throw permission denied';
    END IF;

    -- The signature guard, without which an administrator could write a
    -- colleague's signature for them.
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relname = 'users' AND t.tgname = 'users_guard_signature'
           AND NOT t.tgisinternal
    ) THEN
        RAISE EXCEPTION
          'migration 021: users_guard_signature is missing — one user could set another user''s signature';
    END IF;

    -- And the logo audit, which is the only record of who changed what a
    -- statutory report looks like.
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
         WHERE c.relname = 'organisations' AND t.tgname = 'organisations_audit_logos'
           AND NOT t.tgisinternal
    ) THEN
        RAISE EXCEPTION
          'migration 021: organisations_audit_logos is missing — a logo change would leave no audit trail';
    END IF;

    -- The two constraints that keep a key and a type together.
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
         WHERE conname IN ('users_signature_pair', 'organisations_certificate_logo_pair',
                           'organisations_leea_logo_pair')
    ) THEN
        RAISE EXCEPTION
          'migration 021: a key/type pairing constraint is missing — a signature or logo could be recorded with no way to read it';
    END IF;

    RAISE NOTICE 'migration 021 applied: signatures, certificate logos, premises addresses, premises snapshot';
END $$;

COMMIT;
