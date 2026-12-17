-- ===========================================================================
-- 015 — a thumbnail for the asset photograph
--
-- Asked for by Larkin, 16 Dec 2026: "I'd like the asset photo as a thumb pic
-- on asset page and NFC link page for all."
--
-- A photograph of a piece of equipment is the fastest way to be certain you are
-- looking at the right machine, and the spec says exactly that — Ch.8 rank 2:
-- "Enough that the scanner is certain they are looking at the right machine."
-- But a 300 KB photograph is the wrong thing to draw in a list: a label sheet
-- of 200 assets would be 60 MB of images to render a column of squares.
--
-- So a photograph now has two objects: the one that was uploaded, and a 200px
-- square derived from it. The derivation happens in the browser, at the same
-- moment as the downscale, for the reason Ch.14 gives: "Handle it in the
-- browser, before upload." It costs nothing extra at upload time because the
-- bitmap is already decoded.
--
-- WHAT CHANGES
--
--   1. `documents` gains `thumbnail_key` and `thumbnail_bytes`. Both nullable,
--      because a manual or a certificate has no thumbnail and a photograph
--      uploaded before this migration has none either.
--
--   2. Nothing else. The existing read paths treat a null `thumbnail_key` as
--      "serve the original" — a photograph with no thumbnail is not broken, it
--      is just bigger. That is why this migration adds columns and backfills
--      nothing: there is no wrong data to correct, only an absent optimisation.
--
-- Idempotent: safe to run more than once.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The two columns
--
--    `thumbnail_bytes` is carried for the same reason `bytes` is: the examiner
--    should be able to see that the image really did get small (Ch.7), and the
--    number is otherwise unknowable once the object is in the bucket.
-- ---------------------------------------------------------------------------
ALTER TABLE documents ADD COLUMN IF NOT EXISTS thumbnail_key   text;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS thumbnail_bytes bigint;

COMMENT ON COLUMN documents.thumbnail_key IS
  'Object-store key of the 200px square derived from a photograph. NULL means '
  'serve storage_key instead — a larger image, not a broken one.';

-- ---------------------------------------------------------------------------
-- 2. The public photo path
--
--    The label page is Ch.8's "highest-risk surface in the product", and its
--    rule is that the anonymous read surface is a SEPARATE CODE PATH with a
--    fixed, enumerated column list — not the authenticated view with fields
--    hidden. So this is a function, not a policy, exactly like
--    public_asset_status() in migration 004.
--
--    WHAT IT MAY RETURN: the object key of one photograph, by token. The key
--    never reaches the browser — the app fetches the object itself and the
--    visitor is served an opaque /a/{token}/photo URL — so the tenant and
--    customer ids inside the key are not exposed. What the visitor sees is one
--    picture of the machine.
--
--    WHY THIS IS SAFE AGAINST THE CH.8 "MUST NEVER APPEAR" LIST:
--
--      * "defect photographs" — a defect photograph is attached to an
--        INSPECTION (owner_inspection_id), and this function only ever looks at
--        documents attached to the ASSET (owner_asset_id). An examiner's
--        findings cannot appear here by construction, not by filtering.
--
--      * visibility — the row must be marked `public_summary`. Photographs
--        taken in the examine screen are `internal` and are never returned.
--
--      * the customer's public visibility toggle — the same
--        coalesce(public_visibility_override, public_visibility_default) =
--        'opt_in' test as the status read. Turning a customer's public page off
--        removes the photograph with it, on the very next scan.
--
--      * nothing enumerable — one row, by token, and zero rows for every
--        failure alike (unknown token, deleted asset, visibility off).
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public_asset_photo(p_token text)
RETURNS TABLE (
    storage_key text,
    mime_type   text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
    SELECT coalesce(nullif(d.thumbnail_key, ''), d.storage_key) AS storage_key,
           CASE WHEN nullif(d.thumbnail_key, '') IS NOT NULL
                THEN 'image/jpeg'
                ELSE d.mime_type END                          AS mime_type
      FROM assets a
      JOIN customers     c ON c.id = a.customer_id
      JOIN organisations o ON o.id = a.organisation_id
      JOIN LATERAL (
            SELECT dd.thumbnail_key, dd.storage_key, dd.mime_type
              FROM documents dd
             WHERE dd.owner_asset_id = a.id
               AND dd.document_type = 'photo'
               AND dd.deleted_at IS NULL
               AND dd.visibility = 'public_summary'
             ORDER BY dd.ingested_at DESC
             LIMIT 1
           ) d ON true
     WHERE a.public_token = p_token
       AND a.deleted_at IS NULL
       AND coalesce(c.public_visibility_override, o.public_visibility_default) = 'opt_in'
$$;

COMMENT ON FUNCTION public_asset_photo(text) IS
  'The identification photograph for one asset, by public token. Asset-level '
  'photos only (never inspection defect photos), public_summary visibility '
  'only, and only while the customer public toggle is on.';

REVOKE ALL ON FUNCTION public_asset_photo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public_asset_photo(text) TO loler_public;

-- ---------------------------------------------------------------------------
-- 3. Assert it took
-- ---------------------------------------------------------------------------
DO $$
DECLARE
    v_n int;
BEGIN
    SELECT count(*) INTO v_n
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name   = 'documents'
       AND column_name IN ('thumbnail_key', 'thumbnail_bytes');

    IF v_n <> 2 THEN
        RAISE EXCEPTION
          'migration 015: expected documents.thumbnail_key and '
          'documents.thumbnail_bytes to exist, found % of 2', v_n;
    END IF;

    -- A thumbnail is a photograph concept. Recording one against a certificate
    -- would hint at a code path that should not exist; this only asserts the
    -- columns are unconstrained, so the application decides. Nothing to check
    -- here beyond existence — deliberately, so no CHECK is added that would
    -- have to be revisited when a manual gains a cover image.

    -- The public photo function must exist and must be callable by the
    -- anonymous role, and by nothing wider.
    IF NOT EXISTS (
      SELECT 1 FROM pg_proc p
        JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public' AND p.proname = 'public_asset_photo'
    ) THEN
        RAISE EXCEPTION 'migration 015: public_asset_photo() was not created';
    END IF;

    IF NOT has_function_privilege('loler_public', 'public_asset_photo(text)', 'EXECUTE') THEN
        RAISE EXCEPTION
          'migration 015: loler_public cannot execute public_asset_photo(); '
          'the public label page would show no photograph';
    END IF;

    IF has_function_privilege('public', 'public_asset_photo(text)', 'EXECUTE') THEN
        RAISE EXCEPTION
          'migration 015: public_asset_photo() is executable by PUBLIC — '
          'it must be reachable only through loler_public';
    END IF;

    -- The function must be owned by a role that can see through FORCE RLS, for
    -- the same reason migration 004 asserts it of public_asset_status(): a
    -- non-bypassing owner would return zero rows for every token, silently.
    SELECT count(*) INTO v_n
      FROM pg_proc p
      JOIN pg_namespace n ON n.oid = p.pronamespace
      JOIN pg_roles r     ON r.oid = p.proowner
     WHERE n.nspname = 'public'
       AND p.proname  = 'public_asset_photo'
       AND (r.rolsuper OR r.rolbypassrls);

    IF v_n <> 1 THEN
        RAISE EXCEPTION
          'migration 015: public_asset_photo() is owned by a role that is neither '
          'superuser nor BYPASSRLS. Every table is RLS FORCEd, so it would return '
          'zero rows for every token. Fix: ALTER FUNCTION public_asset_photo(text) '
          'OWNER TO postgres;';
    END IF;

    -- And it must read ASSET photos only. A regression to owner_inspection_id
    -- would put an examiner's defect photographs on a public page — the single
    -- worst thing this function could do. Assert the body says owner_asset_id
    -- and does not mention owner_inspection_id.
    IF (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
         WHERE n.nspname='public' AND p.proname='public_asset_photo')
         NOT LIKE '%owner_asset_id%'
       OR (SELECT prosrc FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
            WHERE n.nspname='public' AND p.proname='public_asset_photo')
         LIKE '%owner_inspection_id%'
    THEN
        RAISE EXCEPTION
          'migration 015: public_asset_photo() must select owner_asset_id and must '
          'never reference owner_inspection_id — defect photographs are on the '
          'Ch.8 must-never-appear list';
    END IF;

    RAISE NOTICE
      'migration 015: photographs may carry a derived thumbnail; '
      'existing rows have none and fall back to the original image; '
      'public_asset_photo() serves asset-level public_summary photos only';
END $$;

COMMIT;
