import 'server-only';
import type { PoolClient } from 'pg';
import {
  queryRegister,
  type RegisterResult,
  type SortDir,
} from './register-query';
import type { ColumnKey } from './register-columns';
import { portalColumnFilterAllowed, PORTAL_ALL } from './portal-columns';

/**
 * The customer's asset list.
 *
 * Same query builder as the register, with a narrower input. Reusing
 * queryRegister rather than writing a second SQL statement is the whole point:
 * one place builds the WHERE and the ORDER BY, so a filter that is escaped
 * safely for the office is escaped safely for a customer, and the two cannot
 * drift apart.
 *
 * WHAT IS NOT ALLOWED
 *
 *   customerId  — a customer has exactly one customer. RLS already pins it
 *                 (assets_select_tenant: is_staff() OR customer_id =
 *                 current_customer()). Accepting a customerId from the browser
 *                 would either do nothing or be an attempt to widen the scope;
 *                 refusing it keeps the intent clear.
 *   sort        — only the columns the portal actually shows. Sorting the list
 *                 by a column the customer cannot see would look like the rows
 *                 had arrived in a random order.
 *   swl / category / equipmentClass — internal vocabulary, not offered.
 *   ids         — a customer does not tick boxes, so there is no selection
 *                 parameter to accept. Refusing it is one less way in.
 *
 * Paging arrived with the office's, 17 Dec 2026: a customer with two thousand
 * pieces of kit should get pages, not a truncated list.
 */

export type PortalFilter = {
  q?: string;
  siteId?: string;
  status?: string;
};

export type PortalQuery = {
  filter: PortalFilter;
  sort?: ColumnKey;
  dir?: SortDir;
  page?: number;
  pageSize?: number;
};

export async function queryPortalAssets(
  c: PoolClient,
  q: PortalQuery
): Promise<RegisterResult> {
  const sort = q.sort && portalColumnFilterAllowed(q.sort) ? q.sort : undefined;

  const result = await queryRegister(c, {
    // Customer id, category and SWL are deliberately not passed through.
    filter: {
      q: q.filter.q,
      siteId: q.filter.siteId,
      status: q.filter.status,
    },
    sort,
    dir: q.dir,
    page: q.page,
    pageSize: q.pageSize,
  });

  // The portal offers no category or class filter, so their facets are not
  // returned. The statuses are, because the portal filters on status.
  return {
    ...result,
    facets: { statuses: result.facets.statuses, categories: [], classes: [] },
  };
}

/** Which columns a customer may ask for, as a defensively-parsed list. */
export function portalColumnsFrom(raw: string | undefined | null): ColumnKey[] {
  if (!raw) return PORTAL_ALL.slice(0, 4);
  const picked = raw
    .split(',')
    .map((s) => s.trim())
    .filter((k): k is ColumnKey => portalColumnFilterAllowed(k as ColumnKey));
  return picked.length > 0 ? picked : PORTAL_ALL.slice(0, 4);
}
