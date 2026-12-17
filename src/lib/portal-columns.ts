/**
 * The customer's asset list — a deliberately smaller column set.
 *
 * Spec Ch.3 principle 5 is unambiguous about this:
 *
 *     "The administrator's asset table should show twelve columns at 1280px.
 *      The customer's asset list should show four things per row. Do not
 *      average the two — build both from one table component with a density
 *      prop and a column set per role."
 *
 * and Ch.2 calls the alternative out as "the most common failure of this kind
 * of product": the customer view being the internal view with the buttons
 * hidden. So this is not a tidied-up copy of the register's column list — it is
 * a short list, chosen for one question.
 *
 * THE ONE QUESTION
 * Ch.4: the customer is "infrequent, months apart, no memory of the interface"
 * with exactly one question — "is my kit in test and where is the certificate?"
 * Every column here serves that. There is no SWL, no equipment class, no
 * internal category: a customer does not sort their own equipment by our
 * classification, and a column they do not use is noise on a phone.
 *
 * WHAT THE CUSTOMER CANNOT HAVE
 *   no photo column     — the register thumbnail is a staff convenience and
 *                         costs one request per row on a phone with poor signal
 *   no internal refs    — category, class, model are our vocabulary
 *   no public_token     — Ch.8: a customer never sees a token; the portal is
 *                         behind a login and the public page is by token alone
 *
 * Sorting and filtering are the same machinery as the register (lib/register-
 * columns.ts) so there is one table component and one query builder. What
 * differs is the list of keys.
 */

import type { ColumnDef, ColumnKey, RegisterRow } from './register-columns';
import { COLUMN_BY_KEY } from './register-columns';

/** The four things per row that Ch.3 asks for. */
export const PORTAL_COLUMNS: ColumnKey[] = [
  'asset_tag',
  'description',
  'status',
  'next_due_at',
];

/** What a customer may add to the list, if they want more than four. */
export const PORTAL_OPTIONAL: ColumnKey[] = ['site_name', 'last_examined_at', 'serial_number'];

/** Everything the portal can show, in the order it is offered. */
export const PORTAL_ALL: ColumnKey[] = [...PORTAL_COLUMNS, ...PORTAL_OPTIONAL];

export const PORTAL_STORAGE_KEY = 'loler.portal.columns.v1';

export function portalColumnDefs(keys: ColumnKey[]): ColumnDef[] {
  return keys.filter((k) => PORTAL_ALL.includes(k)).map((k) => COLUMN_BY_KEY[k]);
}

/** Only the columns a customer is allowed to sort and filter on. */
export function portalColumnFilterAllowed(key: ColumnKey): boolean {
  return PORTAL_ALL.includes(key);
}

/**
 * A portal row is the same shape as a register row.
 *
 * Deliberately the same type: it means the table component, the CSV writer and
 * the PDF renderer need no second code path. The fields a customer must not see
 * are simply never selected by the portal query — and RLS is the backstop, not
 * this file.
 */
export type PortalRow = RegisterRow;
