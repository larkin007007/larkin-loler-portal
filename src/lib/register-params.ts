/**
 * Read the register's state out of a query string.
 *
 * Used by the page (to build the query) and by the CSV / Excel / PDF endpoints
 * (to rebuild the *same* query). One parser, so a file cannot be a different
 * filter from the screen it was exported from — which is the failure that
 * matters here, because the file goes to an auditor.
 *
 * Safe to import into a client component: no database, no server-only import.
 */

import type { ColumnKey, RegisterRow } from './register-columns';
import { COLUMN_BY_KEY } from './register-columns';
import { clampPageSize, parsePage, isSortableKey } from './register-page';
import type { RegisterFilter, SortDir } from './register-query';

/** The filter keys, in the order they appear in a link. */
export const FILTER_KEYS = [
  'q',
  'customerId',
  'siteId',
  'status',
  'category',
  'equipmentClass',
  'swlMin',
  'swlMax',
] as const;

/** Everything that describes a view, including the page window. */
export const VIEW_KEYS = [...FILTER_KEYS, 'sort', 'dir', 'page', 'pageSize'] as const;

export type RawParams = Record<string, string | string[] | undefined>;

export type { RegisterFilter };

function one(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) v = v[0];
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t === '' ? undefined : t;
}

function num(v: string | string[] | undefined): number | undefined {
  const s = one(v);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

/** Next's searchParams, or a URLSearchParams, as a plain record. */
export function toRecord(input: RawParams | URLSearchParams): RawParams {
  if (typeof (input as URLSearchParams).get === 'function') {
    const out: RawParams = {};
    (input as URLSearchParams).forEach((v, k) => {
      out[k] = v;
    });
    return out;
  }
  return input as RawParams;
}

export function filterFrom(sp: RawParams): RegisterFilter {
  return {
    q: one(sp.q),
    customerId: one(sp.customerId),
    siteId: one(sp.siteId),
    status: one(sp.status),
    category: one(sp.category),
    equipmentClass: one(sp.equipmentClass),
    swlMin: num(sp.swlMin),
    swlMax: num(sp.swlMax),
  };
}

/**
 * The filter a *form* submits, where the fields are prefixed `f_`.
 *
 * The bulk bar carries the current filter into a server action so that "select
 * all matching" can be rebuilt on the server. It cannot send a URL, and it must
 * not send a list of ids — so it sends the filter, field by field.
 */
export function filterFromForm(formData: FormData): RegisterFilter {
  const text = (name: string): string | undefined => {
    const raw = String(formData.get(name) ?? '').trim();
    return raw === '' ? undefined : raw;
  };
  const number = (name: string): number | undefined => {
    const raw = String(formData.get(name) ?? '').trim();
    if (!raw) return undefined;
    const n = Number(raw);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    q: text('f_q'),
    customerId: text('f_customerId'),
    siteId: text('f_siteId'),
    status: text('f_status'),
    category: text('f_category'),
    equipmentClass: text('f_equipmentClass'),
    swlMin: number('f_swlMin'),
    swlMax: number('f_swlMax'),
  };
}

export function sortFrom(sp: RawParams): {
  sort: ColumnKey | undefined;
  dir: SortDir;
} {
  const s = one(sp.sort);
  return {
    sort: isSortableKey(s) ? s : undefined,
    dir: one(sp.dir) === 'desc' ? 'desc' : 'asc',
  };
}

export function windowFrom(sp: RawParams): { page: number; pageSize: number } {
  return {
    page: parsePage(one(sp.page)),
    pageSize: clampPageSize(one(sp.pageSize)),
  };
}

/** Is any filter set? Drives the "Clear" button and the empty-state wording. */
export function hasFilter(f: RegisterFilter): boolean {
  return Object.values(f).some((v) => v !== undefined);
}

/**
 * The columns asked for in a `cols=` parameter, keeping only ones that exist.
 *
 * A URL with no `cols` falls back to the caller's default so a hand-typed link
 * still works, and an unknown key is dropped rather than rejected: a stale
 * bookmark must render a register, not a 400.
 */
export function columnsFrom(
  sp: RawParams,
  allowed: readonly ColumnKey[],
  fallback: readonly ColumnKey[]
): ColumnKey[] {
  const raw = one(sp.cols);
  if (!raw) return [...fallback];
  const picked = raw
    .split(',')
    .map((s) => s.trim())
    .filter(
      (k): k is ColumnKey => k in COLUMN_BY_KEY && allowed.includes(k as ColumnKey)
    );
  return picked.length > 0 ? picked : [...fallback];
}

/** The query string for the current view — used to build links. */
export function viewQuery(params: URLSearchParams | RawParams): string {
  const rec = toRecord(params);
  const q = new URLSearchParams();
  for (const k of VIEW_KEYS) {
    const v = one(rec[k]);
    if (v) q.set(k, v);
  }
  return q.toString();
}

/** The ids of a `ids=` parameter, as a defensively-parsed list. */
export function idsFrom(sp: RawParams): string[] {
  const raw = one(sp.ids) ?? '';
  const out: string[] = [];
  for (const s of raw.split(',')) {
    const t = s.trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) {
      out.push(t);
    }
  }
  return out;
}

/**
 * The ids of an `excludeIds=` parameter.
 *
 * Sent when the selection is "all matching this filter" and some rows were
 * ticked back off. Same shape and same validation as `ids`, deliberately: both
 * are uuid lists that reach `= ALL(...)` / `<> ALL(...)`, and a malformed one
 * would fail the cast with a message about uuid syntax that helps nobody.
 */
export function excludeIdsFrom(sp: RawParams): string[] {
  const raw = one(sp.excludeIds) ?? '';
  const out: string[] = [];
  for (const s of raw.split(',')) {
    const t = s.trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(t)) {
      out.push(t);
    }
  }
  return out;
}

/** A row with just enough to print in a summary line. */
export type RowRef = Pick<RegisterRow, 'id' | 'asset_tag'>;
