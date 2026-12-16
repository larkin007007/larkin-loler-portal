import 'server-only';

import { withPublicRole } from './db';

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
