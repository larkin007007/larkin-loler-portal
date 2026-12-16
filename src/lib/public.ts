import 'server-only';

import { withPublicRole } from './db';
import { objectStore } from './storage';

/**
 * The anonymous read surface.
 *
 * Spec Ch.13: "The public endpoint is a separate code path. Not the customer
 * asset view with fields hidden. Write one query that selects only the seven
 * public fields, by token, and cannot return anything else."
 *
 * This file imports nothing from `auth.ts` and nothing from the tenant query
 * layer. It cannot read a session, it has no `TenantContext`, and there is no
 * code path from here into `withTenant`. The only query it can run is the
 * SECURITY DEFINER function created in migration 004, whose RETURNS TABLE
 * signature is the seven fields.
 *
 * If someone later adds an eighth field to the asset model, it does not appear
 * here — it would have to be added to that function signature, which is a
 * visible, reviewable edit in a migration rather than a silent leak.
 */

export type PublicStatus =
  | 'never_tested'
  | 'in_test'
  | 'due_soon'
  | 'overdue'
  | 'out_of_service';

export type PublicAsset = {
  status: PublicStatus;
  description: string;
  asset_tag: string;
  swl_kg: number | null;
  last_examined_at: string | null;
  next_due_at: string | null;
  owner_name: string | null;
};

/**
 * Resolve one asset by its public token.
 *
 * Returns null for every failure alike: unknown token, deleted asset, or a
 * customer whose public visibility an administrator has turned off. The caller
 * cannot tell those apart, and should not — distinguishing them would let an
 * anonymous visitor probe which tokens are real.
 *
 * The token is passed as a bound parameter, so there is nothing to inject into.
 */
export async function getPublicAsset(token: string): Promise<PublicAsset | null> {
  // A token is 22 characters of hex from the seed. Reject anything that is
  // obviously not one before it reaches the database at all.
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return null;

  const rows = await withPublicRole(async (c) => {
    const { rows } = await c.query<PublicAsset>(
      `SELECT status, description, asset_tag, swl_kg,
              to_char(last_examined_at, 'YYYY-MM-DD') AS last_examined_at,
              to_char(next_due_at, 'YYYY-MM-DD')       AS next_due_at,
              owner_name
         FROM public_asset_status($1)`,
      [token]
    );
    return rows;
  });

  return rows.length === 1 ? rows[0] : null;
}

/**
 * The identification photograph for one asset, by public token.
 *
 * Spec Ch.8 rank 2: "Enough that the scanner is certain they are looking at the
 * right machine." A picture of the equipment does that better than any amount
 * of text — and this is the ONLY thing a visitor may ever see of a document.
 *
 * It goes through `public_asset_photo()`, a SECURITY DEFINER function added in
 * migration 015, for the same reason the status read does: the anonymous surface
 * is a separate code path with a fixed column list. That function returns an
 * ASSET-level `public_summary` photo only — never an inspection's defect
 * photograph (Ch.8's must-never-appear list), and only while the customer's
 * public toggle is on.
 *
 * The object key never leaves the server: it is turned into bytes here and the
 * visitor is served an opaque /a/{token}/photo URL. So the tenant and customer
 * ids inside the key are not exposed.
 */
export async function getPublicAssetPhoto(
  token: string
): Promise<{ bytes: Uint8Array; mime: string } | null> {
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return null;

  const rows = await withPublicRole(async (c) => {
    const { rows } = await c.query<{ storage_key: string; mime_type: string }>(
      `SELECT storage_key, mime_type FROM public_asset_photo($1)`,
      [token]
    );
    return rows;
  });

  if (rows.length !== 1) return null;

  let bytes: Uint8Array;
  try {
    bytes = await objectStore().read(rows[0].storage_key);
  } catch {
    // A row with no object behind it is not a reason to break the page. The
    // page simply shows no photograph.
    return null;
  }

  return { bytes, mime: rows[0].mime_type };
}

/**
 * "Request full record" — a form, not a download (Ch.8 rank 5).
 *
 * The organisation is resolved from the token inside the function, so the
 * caller cannot choose whose queue the request lands in.
 */
export async function requestFullRecord(
  token: string,
  name: string,
  email: string
): Promise<boolean> {
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return false;

  return withPublicRole(async (c) => {
    const { rows } = await c.query<{ ok: boolean }>(
      `SELECT public_request_record($1, $2, $3) AS ok`,
      [token, name, email]
    );
    return rows[0]?.ok === true;
  });
}

/**
 * Does this token's asset have a public identification photograph?
 *
 * A boolean only — the bytes are fetched by /a/{token}/photo, not carried in the
 * page payload. The status read is not touched: migration 015 deliberately did
 * not widen public_asset_status()'s seven-column signature, because that list is
 * the guard rail (Ch.13).
 */
export async function hasPublicAssetPhoto(token: string): Promise<boolean> {
  if (!/^[a-f0-9]{16,64}$/i.test(token)) return false;

  const rows = await withPublicRole(async (c) => {
    const { rows } = await c.query(`SELECT 1 FROM public_asset_photo($1)`, [token]);
    return rows;
  });

  return rows.length === 1;
}
