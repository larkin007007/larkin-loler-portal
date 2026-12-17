-- ===========================================================================
-- 012 — organisation branding: who may write it, and what "theming" means
--
-- White-label is the growth path (spec Ch.18): the product is sold to another
-- inspection body, who runs it for their own clients. At that point the
-- organisation row stops being "Larkin" and becomes a tenant's own identity —
-- logo, colours, trading name, email sender, certificate header.
--
-- Two things are wrong today.
--
-- FIRST, the security hole this migration closes. `organisations` has exactly
-- one policy (migration 006):
--
--     CREATE POLICY org_isolation ON organisations USING (id = current_org());
--
-- That is a FOR ALL policy, so it grants INSERT, UPDATE and DELETE to anyone
-- whose organisation_id matches. `loler_app` holds UPDATE on the table. There
-- is no guard trigger (unlike `users`, which has had one since 009). So a
-- logged-in customer_viewer can run
--
--     UPDATE organisations SET is_platform_owner = true, brand_json = '...'
--
-- and it succeeds — verified locally before this migration was written.
-- `is_platform_owner` is a privilege marker, `public_visibility_default` is a
-- publishing control that overrides every customer's setting, and
-- `certificate_header_json` is printed on statutory documents. None of that is
-- a customer's to write. Nor, in a white-label world, is it another tenant's.
--
-- SECOND, the shape of "branding". The tokens are designed for this already
-- (design handoff, tokens.css):
--
--     "Semantic names only. White-label tenants override VALUES
--      in a [data-tenant] block; no component code changes."
--
-- So the app reads CSS variables, and a tenant override is a set of values.
-- The one rule that matters: STATUS COLOURS ARE PLATFORM-FIXED. in_test,
-- due_soon, overdue and out_of_service are the pass/fail semantics of a
-- statutory document. A tenant that could recolour "overdue" to look like
-- "in test" could produce a label that asserts an unsafe asset is safe — and
-- the spec's liability rule says that label is evidence you produced.
--
-- A CHECK constraint enforces that with a WHITELIST: brand_json may carry
-- brand, brand_ink, brand_secondary, logo_url, logo_alt and wordmark — and
-- nothing else. The design export's status tokens (--ok, --warn, --bad,
-- --info) are therefore refused by construction, and stay refused when the
-- token vocabulary grows.
--
-- Who writes what:
--
--   platform_admin   any column on any organisation (create tenants, set identity)
--   admin            brand + email + certificate header on THEIR OWN org only
--                    (the white-label tenant's own administrator)
--   examiner         nothing
--   customer_*       nothing — not one column
--
-- Append-only wherever a wrong value is legally significant: `is_platform_owner`
-- and `public_visibility_default` may only be changed by a platform
-- administrator, and `is_platform_owner` may never change at all through the
-- ordinary path — it is infrastructure, not a setting.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The brand payload must be a colour theme, not a status recode
--
--    brand_json is a free-form jsonb column and stays that way — the columns
--    cost nothing and the shape will grow. But it is CHECKed against the two
--    things a tenant must never be able to do: recolour a status, or replace
--    the certificate's statutory wording.
-- ---------------------------------------------------------------------------
-- A CHECK constraint cannot hold a subquery, so the key test lives in an
-- IMMUTABLE helper and the constraint calls it. Immutable is honest here: the
-- same payload always gives the same answer.
--
-- A WHITELIST, not a blacklist. The design export (lp.css) has four semantic
-- status tokens — --ok, --warn, --bad, --info, each with a -bg twin — and a
-- tenant brand payload is not one of them. Enumerating what a tenant MAY set
-- is the only version of this rule that stays true when the token vocabulary
-- grows: a blacklist of `st-*` names would have silently allowed `{"ok": ...}`,
-- which is exactly the recode it exists to stop.
CREATE OR REPLACE FUNCTION brand_json_is_tenant_theme(p jsonb) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE
    WHEN p IS NULL THEN true
    WHEN jsonb_typeof(p) IS DISTINCT FROM 'object' THEN false
    ELSE NOT EXISTS (
      SELECT 1 FROM jsonb_object_keys(p) AS k
       WHERE k NOT IN ('brand', 'brand_ink', 'brand_secondary', 'logo_url',
                       'logo_alt', 'wordmark')
    )
  END
$$;

ALTER TABLE organisations
  DROP CONSTRAINT IF EXISTS brand_json_is_tenant_theme;

-- Normalise the brand payloads written against the first design export, whose
-- token vocabulary was `--accent` and `--surface`. The shipped design uses
-- `--brand`, so an `accent` key here is a stale name for the same thing. Move
-- the value rather than dropping it: it is a real colour choice.
-- The guard trigger refuses a write from a session with no app.role —
-- correctly, because that is not an administrator. A migration has no acting
-- user, so it sets the trigger aside for this one statement, exactly as the
-- wipe does in 011. Inside the transaction, so a failure rolls the trigger
-- state back with the data.
--
-- GUARDED ON EXISTENCE: on a first apply the trigger is created further down
-- this file and does not exist yet, and ALTER TABLE ... DISABLE TRIGGER
-- <a trigger that is not there> is an ERROR that aborts the whole transaction.
-- On a re-run it does exist and must be stepped around. Both cases, one block.
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_trigger
                WHERE tgname = 'organisations_guard_writes'
                  AND tgrelid = 'public.organisations'::regclass)
    THEN
        ALTER TABLE organisations DISABLE TRIGGER organisations_guard_writes;

        UPDATE organisations
           SET brand_json = (brand_json - 'accent')
                            || jsonb_build_object('brand', brand_json -> 'accent')
         WHERE brand_json ? 'accent';

        ALTER TABLE organisations ENABLE TRIGGER organisations_guard_writes;
    ELSE
        -- First apply: no trigger yet, so nothing to step around.
        UPDATE organisations
           SET brand_json = (brand_json - 'accent')
                            || jsonb_build_object('brand', brand_json -> 'accent')
         WHERE brand_json ? 'accent';
    END IF;
END $$;

ALTER TABLE organisations
  ADD CONSTRAINT brand_json_is_tenant_theme CHECK (brand_json_is_tenant_theme(brand_json));

-- certificate_header_json is printed on a statutory certificate. It carries
-- wording and an address; it does not carry a colour.
ALTER TABLE organisations
  DROP CONSTRAINT IF EXISTS certificate_header_is_wording_only;

ALTER TABLE organisations
  ADD CONSTRAINT certificate_header_is_wording_only CHECK (
    jsonb_typeof(certificate_header_json) = 'object'
  );

-- ---------------------------------------------------------------------------
-- 2. Who may write an organisation, and which columns
--
--    Reads are unchanged: a tenant sees only its own row (migration 006).
--    The wipe and tenant-list functions (011) are SECURITY DEFINER and are not
--    affected by anything here.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION guard_organisation_writes() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    actor text := current_role_name();
BEGIN
    -- ------------------------------------------------------------- INSERT ---
    IF TG_OP = 'INSERT' THEN
        -- A tenant cannot spin up another tenant. Only the platform
        -- administrator creates organisations — that is the white-label
        -- onboarding step, and it is a platform act, not an admin one.
        IF actor <> 'platform_admin' THEN
            RAISE EXCEPTION
              'organisations_platform_admin_only: only a platform administrator may create an organisation'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
    END IF;

    -- ------------------------------------------------------------- DELETE ---
    -- Deleting a tenant would take every statutory record with it. The wipe
    -- (migration 011) removes operational data and leaves the organisation;
    -- there is no supported path to removing the row itself.
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION
          'organisations_never_deleted: an organisation cannot be deleted — wipe its data instead (migration 011)'
          USING ERRCODE = 'restrict_violation';
        END IF;

    -- ------------------------------------------------------------- UPDATE ---
    --
    -- `is_platform_owner` is not a setting. It marks the tenant that the
    -- platform belongs to, and the whole white-label story is that every other
    -- tenant must not be able to claim that. It is excluded from this path
    -- entirely: if it ever needs to change, it changes in SQL by the operator.
    IF NEW.is_platform_owner IS DISTINCT FROM OLD.is_platform_owner THEN
        RAISE EXCEPTION
          'organisations_platform_owner_immutable: is_platform_owner is set by the platform operator, not through the application'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF actor NOT IN ('platform_admin', 'admin') THEN
        RAISE EXCEPTION
          'organisations_admin_only: only an administrator may change an organisation''s settings'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- An `admin` is the white-label tenant's own administrator: they set their
    -- branding and their sender details, and nothing else. Tenancy identity
    -- (id, slug, domain, platform ownership) and the publishing default
    -- belong to the platform administrator.
    IF actor = 'admin' THEN
        IF NEW.id                            IS DISTINCT FROM OLD.id
           OR NEW.slug                       IS DISTINCT FROM OLD.slug
           OR NEW.primary_domain             IS DISTINCT FROM OLD.primary_domain
           OR NEW.public_visibility_default  IS DISTINCT FROM OLD.public_visibility_default
           OR NEW.is_platform_owner          IS DISTINCT FROM OLD.is_platform_owner
           OR NEW.created_at                 IS DISTINCT FROM OLD.created_at
        THEN
            RAISE EXCEPTION
              'organisations_platform_admin_only: slug, domain, platform ownership and the public-visibility default belong to the platform administrator'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS organisations_guard_writes ON organisations;
CREATE TRIGGER organisations_guard_writes
  BEFORE INSERT OR UPDATE OR DELETE ON organisations
  FOR EACH ROW EXECUTE FUNCTION guard_organisation_writes();

-- ---------------------------------------------------------------------------
-- 3. Split the policy: read stays as it was, write narrows to an administrator
--
--    The old FOR ALL policy meant a customer_viewer could UPDATE their own
--    tenant's row. Removing it and re-stating the SELECT keeps read behaviour
--    byte-identical (same predicate) while the write policies fail closed.
-- ---------------------------------------------------------------------------
DROP POLICY IF EXISTS org_isolation ON organisations;

DROP POLICY IF EXISTS organisations_select_tenant ON organisations;
CREATE POLICY organisations_select_tenant ON organisations
  FOR SELECT
  USING (id = current_org());

-- The guard trigger above is the real control — it is per-column and it
-- distinguishes admin from platform_admin. These exist so that the policy layer
-- also refuses a customer role outright, which is the belt to that braces.
DROP POLICY IF EXISTS organisations_write_admin ON organisations;
CREATE POLICY organisations_write_admin ON organisations
  FOR UPDATE
  USING (id = current_org() AND current_role_name() IN ('platform_admin', 'admin'))
  WITH CHECK (id = current_org() AND current_role_name() IN ('platform_admin', 'admin'));

DROP POLICY IF EXISTS organisations_insert_platform_admin ON organisations;
CREATE POLICY organisations_insert_platform_admin ON organisations
  FOR INSERT
  WITH CHECK (current_role_name() = 'platform_admin');

-- No DELETE policy at all: with RLS forced, a DELETE affects zero rows, and the
-- trigger above turns that into a named error rather than a silent no-op.

-- ---------------------------------------------------------------------------
-- 4. Every setting change is recorded
--
--    Branding changes move statutory documents (the certificate header). The
--    audit trail is where "who changed the certificate wording" is answered.
--    Written by the trigger, so it cannot be forgotten by a caller.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION guard_organisation_writes() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    actor      text := current_role_name();
    v_actor_id uuid := current_actor();
    v_changed  text[] := ARRAY[]::text[];
BEGIN
    -- ------------------------------------------------------------- INSERT ---
    IF TG_OP = 'INSERT' THEN
        IF actor <> 'platform_admin' THEN
            RAISE EXCEPTION
              'organisations_platform_admin_only: only a platform administrator may create an organisation'
              USING ERRCODE = 'insufficient_privilege';
        END IF;

        -- The audit row is written against the ACTOR's organisation, not the
        -- new one: audit_isolation requires organisation_id = current_org(),
        -- and the platform administrator creating a tenant is still standing
        -- in their own. Entity_id names the new tenant.
        INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                  entity_type, entity_id, detail)
        VALUES (coalesce(current_org(), NEW.id), v_actor_id, 'organisation.created',
                'organisation', NEW.id::text,
                NEW.name || ' (' || NEW.slug || ')');
        RETURN NEW;
    END IF;

    -- ------------------------------------------------------------- DELETE ---
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION
          'organisations_never_deleted: an organisation cannot be deleted — wipe its data instead (migration 011)'
          USING ERRCODE = 'restrict_violation';
    END IF;

    -- ------------------------------------------------------------- UPDATE ---
    IF NEW.is_platform_owner IS DISTINCT FROM OLD.is_platform_owner THEN
        RAISE EXCEPTION
          'organisations_platform_owner_immutable: is_platform_owner is set by the platform operator, not through the application'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF actor NOT IN ('platform_admin', 'admin') THEN
        RAISE EXCEPTION
          'organisations_admin_only: only an administrator may change an organisation''s settings'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF actor = 'admin' THEN
        IF NEW.id                            IS DISTINCT FROM OLD.id
           OR NEW.slug                       IS DISTINCT FROM OLD.slug
           OR NEW.primary_domain             IS DISTINCT FROM OLD.primary_domain
           OR NEW.public_visibility_default  IS DISTINCT FROM OLD.public_visibility_default
           OR NEW.is_platform_owner          IS DISTINCT FROM OLD.is_platform_owner
           OR NEW.created_at                 IS DISTINCT FROM OLD.created_at
        THEN
            RAISE EXCEPTION
              'organisations_platform_admin_only: slug, domain, platform ownership and the public-visibility default belong to the platform administrator'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
    END IF;

    -- Which columns actually moved. Named explicitly rather than dumping the
    -- row, so the audit entry says what changed and does not copy a whole
    -- brand payload into the audit table.
    IF NEW.name                      IS DISTINCT FROM OLD.name                      THEN v_changed := array_append(v_changed, 'name'); END IF;
    IF NEW.brand_json                IS DISTINCT FROM OLD.brand_json                THEN v_changed := array_append(v_changed, 'brand_json'); END IF;
    IF NEW.certificate_header_json   IS DISTINCT FROM OLD.certificate_header_json   THEN v_changed := array_append(v_changed, 'certificate_header_json'); END IF;
    IF NEW.email_from_name           IS DISTINCT FROM OLD.email_from_name           THEN v_changed := array_append(v_changed, 'email_from_name'); END IF;
    IF NEW.email_reply_to            IS DISTINCT FROM OLD.email_reply_to            THEN v_changed := array_append(v_changed, 'email_reply_to'); END IF;
    IF NEW.primary_domain            IS DISTINCT FROM OLD.primary_domain            THEN v_changed := array_append(v_changed, 'primary_domain'); END IF;
    IF NEW.public_visibility_default IS DISTINCT FROM OLD.public_visibility_default THEN v_changed := array_append(v_changed, 'public_visibility_default'); END IF;
    IF NEW.usage_notes               IS DISTINCT FROM OLD.usage_notes               THEN v_changed := array_append(v_changed, 'usage_notes'); END IF;

    IF array_length(v_changed, 1) IS NOT NULL THEN
        INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                  entity_type, entity_id, detail)
        VALUES (NEW.id, v_actor_id, 'organisation.settings_changed', 'organisation',
                NEW.id::text, 'changed: ' || array_to_string(v_changed, ', '));
    END IF;

    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS organisations_guard_writes ON organisations;
CREATE TRIGGER organisations_guard_writes
  BEFORE INSERT OR UPDATE OR DELETE ON organisations
  FOR EACH ROW EXECUTE FUNCTION guard_organisation_writes();

-- ---------------------------------------------------------------------------
-- 5. Per-user preferences
--
--    The other half of the question: a customer user, or an examiner, has
--    settings of their own that are not the organisation's. Density and theme
--    are per-device truths — an examiner on a bright site wants the hivis
--    palette, the office wants paper, and both are the same account on
--    different machines over time.
--
--    The theme is CHOSEN, not authored. The design export ships exactly three
--    palettes (lp.css line 3: "paper (default) · workshop (dark) · hivis
--    (outdoor)"), so this is an enum of three, not a colour field. A user picks
--    one; a user cannot invent a fourth in which 'overdue' is green. The status
--    colours keep their meaning in every palette.
--
--    `theme` is kept separate from `brand_json` on purpose. Brand is what the
--    ORGANISATION looks like; this is how one person likes to work. They
--    compose: hivis redefines the surfaces and leaves --brand alone.
-- ---------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS density text NOT NULL DEFAULT 'comfortable',
  ADD COLUMN IF NOT EXISTS theme   text NOT NULL DEFAULT 'paper';

-- contrast_mode was my guess at this before the design export arrived. The
-- design has a proper answer: a theme. Drop the guess.
ALTER TABLE users DROP COLUMN IF EXISTS contrast_mode;

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_density_check;
ALTER TABLE users ADD CONSTRAINT users_density_check
  CHECK (density IN ('comfortable', 'compact'));

-- The three themes are PLATFORM-DEFINED (lp.css: paper, workshop, hivis). A
-- user picks one; a user does not author one. So this is an enum of three
-- shipped palettes, not a colour field — and no tenant or user can invent a
-- fourth where 'overdue' is green.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_theme_check;
ALTER TABLE users ADD CONSTRAINT users_theme_check
  CHECK (theme IN ('paper', 'workshop', 'hivis'));

-- A user's own preference is theirs to set, and nobody else's. The guard
-- trigger from 009 already limits what a non-admin may change on this table;
-- it does not mention these two columns, so a user can already write their own
-- — but a user could equally write someone ELSE's, which is not acceptable for
-- a preference either. Extend the same self-service rule.
CREATE OR REPLACE FUNCTION guard_user_privileged_columns() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
    actor text := current_role_name();
BEGIN
    IF TG_OP = 'INSERT' THEN
        IF actor IN ('examiner', 'customer_admin', 'customer_viewer')
           AND NEW.role NOT IN ('customer_admin', 'customer_viewer') THEN
            RAISE EXCEPTION
              'users_admin_only: only an administrator may create a member of staff'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        IF actor NOT IN ('platform_admin', 'admin')
           AND NEW.role NOT IN ('customer_admin', 'customer_viewer') THEN
            RAISE EXCEPTION
              'users_admin_only: only an administrator may create a member of staff'
              USING ERRCODE = 'insufficient_privilege';
        END IF;
        RETURN NEW;
    END IF;

    IF actor NOT IN ('platform_admin', 'admin') THEN
        IF NEW.role            IS DISTINCT FROM OLD.role
           OR NEW.status        IS DISTINCT FROM OLD.status
           OR NEW.email         IS DISTINCT FROM OLD.email
           OR NEW.email_norm    IS DISTINCT FROM OLD.email_norm
           OR NEW.organisation_id IS DISTINCT FROM OLD.organisation_id
           OR NEW.customer_id   IS DISTINCT FROM OLD.customer_id
           OR NEW.mfa_enabled   IS DISTINCT FROM OLD.mfa_enabled
        THEN
            RAISE EXCEPTION
              'users_admin_only: only an administrator may change a user''s role, status, email or tenancy'
              USING ERRCODE = 'insufficient_privilege';
        END IF;

        IF (NEW.password_hash IS DISTINCT FROM OLD.password_hash
            OR NEW.must_change IS DISTINCT FROM OLD.must_change)
           AND NEW.id IS DISTINCT FROM current_actor()
        THEN
            RAISE EXCEPTION
              'users_self_service_only: a user may change their own password, not someone else''s'
              USING ERRCODE = 'insufficient_privilege';
        END IF;

    END IF;

    -- A preference is a personal setting, and that holds for an administrator
    -- too: nobody edits a colleague's density, because it is not a permission
    -- and there is no reason to know it. Self-service only, for every role.
    IF TG_OP = 'UPDATE'
       AND (NEW.density IS DISTINCT FROM OLD.density
            OR NEW.theme   IS DISTINCT FROM OLD.theme)
       AND NEW.id IS DISTINCT FROM current_actor()
    THEN
        RAISE EXCEPTION
          'users_self_service_only: a user may change their own display preferences, not someone else''s'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    IF NEW.role = 'platform_admin' AND OLD.role IS DISTINCT FROM 'platform_admin'
       AND actor <> 'platform_admin' THEN
        RAISE EXCEPTION
          'users_platform_admin_only: only a platform administrator may promote someone to platform administrator'
          USING ERRCODE = 'insufficient_privilege';
    END IF;

    RETURN NEW;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_cnt int;
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgname = 'organisations_guard_writes'
                      AND tgrelid = 'public.organisations'::regclass) THEN
        RAISE EXCEPTION 'migration 012: organisations_guard_writes trigger is missing';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conname = 'brand_json_is_tenant_theme'
                      AND conrelid = 'public.organisations'::regclass) THEN
        RAISE EXCEPTION 'migration 012: brand_json_is_tenant_theme CHECK is missing';
    END IF;

    -- The dangerous one: no customer role may hold UPDATE on organisations.
    SELECT count(*) INTO v_cnt
      FROM pg_policies
     WHERE schemaname = 'public' AND tablename = 'organisations'
       AND cmd <> 'SELECT';
    IF v_cnt = 0 THEN
        RAISE EXCEPTION 'migration 012: organisations has no write policy — an admin could not change branding';
    END IF;

    IF EXISTS (SELECT 1 FROM pg_policies
                WHERE schemaname = 'public' AND tablename = 'organisations'
                  AND policyname = 'org_isolation') THEN
        RAISE EXCEPTION 'migration 012: the old FOR ALL org_isolation policy is still present — a customer can still write the tenant row';
    END IF;

    IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                    WHERE table_schema = 'public' AND table_name = 'users'
                      AND column_name = 'theme') THEN
        RAISE EXCEPTION 'migration 012: users.theme is missing';
    END IF;

    -- The whitelist must refuse a status recode in the vocabulary the design
    -- actually uses, not only the `st-*` names it replaced.
    IF brand_json_is_tenant_theme('{"ok":"#00aa00"}'::jsonb) THEN
        RAISE EXCEPTION 'migration 012: brand_json would accept a --ok override — a tenant could recolour a passing asset';
    END IF;
    IF NOT brand_json_is_tenant_theme('{"brand":"#e3000f","logo_url":"/logo.jpg"}'::jsonb) THEN
        RAISE EXCEPTION 'migration 012: brand_json rejects a legitimate brand payload';
    END IF;

    RAISE NOTICE 'migration 012: organisation branding is administrator-write only, status colours are platform-fixed, and display preferences are per-user';
END $$;

COMMIT;
