/**
 * Paging constants and helpers — safe for the browser.
 *
 * WHY THIS FILE EXISTS
 * The register table is a client component and it needs the list of offered
 * page sizes, plus clampPageSize when it builds a link. Those used to live in
 * register-query.ts, which starts with `import 'server-only'` because it holds
 * the SQL. Importing a constant from it dragged the whole query module into the
 * browser bundle and the production build refused it:
 *
 *   ./src/lib/register-query.ts [Client Component Browser]
 *   "server-only" ... It should only be used from a Server Component.
 *
 * So the numbers and the small pure functions live here, where both sides can
 * import them, and register-query.ts re-exports them so nothing server-side
 * had to change.
 */

/** The offered page sizes. 100 opens the register; 50 fits a small laptop. */
import type { ColumnKey } from './register-columns';

export const PAGE_SIZES = [50, 100, 200] as const;
export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 200;

/** Clamp an arbitrary number/string to one of the offered page sizes. */
export function clampPageSize(v: number | string | undefined | null): number {
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n)) return DEFAULT_PAGE_SIZE;
  if (n <= 50) return 50;
  if (n <= 100) return 100;
  return MAX_PAGE_SIZE;
}

/** 1-based page number from a query string. Anything odd becomes page 1. */
export function parsePage(v: string | undefined | null): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 1) return 1;
  return Math.floor(n);
}


/**
 * Which columns may be sorted on.
 *
 * Must stay in step with SORT_SQL in register-query.ts — that map holds the SQL
 * expression for each key and is the real whitelist. A stale bookmark like
 * ?sort=old_column should render the register, not a 400, so an unknown key
 * falls back to the default sort.
 */
export const SORTABLE_KEYS: readonly string[] = [
  'asset_tag',
  'description',
  'customer_name',
  'site_name',
  'status',
  'next_due_at',
  'last_examined_at',
  'serial_number',
  'category',
  'equipment_class',
  'swl_kg',
  'model_name',
];

export function isSortableKey(v: string | undefined): v is ColumnKey {
  return Boolean(v && SORTABLE_KEYS.includes(v));
}
