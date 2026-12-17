/**
 * The asset register's column set.
 *
 * Spec Ch.9 puts the register first in the administrator's list:
 *
 *     "Asset register  NOW  20,000 rows, virtualised. Search, saved filters,
 *      column config, bulk select, keyboard navigation, CSV export.
 *      The workhorse."
 *
 * and Ch.4 asks for "twelve columns at 1280px" whose set can be configured per
 * role. This file is that column set, in one place, so the table, the filter
 * row, the printed sheet and the spreadsheet export all describe the same
 * thing. Previously the seven columns were written out by hand inside the page
 * and a column could not exist in a filter but not in a header, or in the
 * header and not in the export.
 *
 * WHAT IS AND IS NOT HERE
 *   * metadata and a value getter per column — no SQL, no React;
 *   * the SQL that sorts and filters each column lives on the server, in
 *     register-query.ts, because it is a query, not a property of the column.
 *
 * Everything here is safe to import into a client component.
 */

/** The columns may be shown in the table. `photo` is display-only. */
export type ColumnKey =
  | 'photo'
  | 'asset_tag'
  | 'description'
  | 'customer_name'
  | 'site_name'
  | 'status'
  | 'next_due_at'
  | 'last_examined_at'
  | 'serial_number'
  | 'category'
  | 'equipment_class'
  | 'swl_kg'
  | 'model_name';

/** How the filter row renders an input for a column. */
export type FilterKind = 'text' | 'number' | 'select' | 'none';

export type ColumnDef = {
  key: ColumnKey;
  header: string;
  /** how a value is drawn in a table cell */
  kind: 'image' | 'text' | 'mono' | 'num' | 'date' | 'status';
  filter: FilterKind;
  /** width in points in the printed PDF sheet */
  pdfWidth: number;
  /** the value that goes into CSV / XLSX. null means an empty cell. */
  value: (r: RegisterRow) => string | number | null;
};

/** One row of the register, as the server sends it. */
export type RegisterRow = {
  id: string;
  asset_tag: string;
  description: string;
  customer_id: string;
  customer_name: string;
  site_id: string | null;
  site_name: string | null;
  status: string;
  /** YYYY-MM-DD, or null when the asset has never been examined */
  next_due_at: string | null;
  last_examined_at: string | null;
  serial_number: string | null;
  category: string | null;
  equipment_class: string | null;
  swl_kg: number | null;
  model_name: string | null;
  has_photo: boolean;
};

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * 2026-12-17 -> "17 Dec 2026".
 *
 * The database sends a plain YYYY-MM-DD string (`to_char`) rather than a
 * timestamp, so there is no timezone to get wrong: a due date is a date, not an
 * instant, and a 21:00 deadline that slides a day for a user in Perth is the
 * kind of bug nobody reports and everybody distrusts.
 */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—';
  const parts = iso.slice(0, 10).split('-');
  if (parts.length !== 3) return iso;
  const [y, m, d] = parts;
  const month = MONTHS[Number(m) - 1];
  if (!month) return iso;
  return `${Number(d)} ${month} ${y}`;
}

/** The status words, duplicated from lib/status.ts to keep this file free of imports. */
const STATUS_WORD: Record<string, string> = {
  never_tested: 'never tested',
  in_test: 'in test',
  due_soon: 'due soon',
  overdue: 'overdue',
  out_of_service: 'out of service',
};

export function statusWord(status: string): string {
  return STATUS_WORD[status] ?? status.replace(/_/g, ' ');
}

/**
 * Sort rank for status.
 *
 * Alphabetical would put `in_test` above `overdue`, which is the wrong way up
 * for a list an administrator scans looking for trouble. The rank is the
 * question being asked: what needs attention first. `never_tested` leads
 * because an asset nobody has examined is the one that can hurt somebody
 * (lib/status.ts says the same thing about the public banner).
 */
export const STATUS_RANK: Record<string, number> = {
  never_tested: 0,
  out_of_service: 1,
  overdue: 2,
  due_soon: 3,
  in_test: 4,
};

export const REGISTER_COLUMNS: ColumnDef[] = [
  {
    key: 'photo',
    header: '',
    kind: 'image',
    filter: 'none',
    pdfWidth: 0,
    value: () => null,
  },
  {
    key: 'asset_tag',
    header: 'Tag',
    kind: 'mono',
    filter: 'text',
    pdfWidth: 74,
    value: (r) => r.asset_tag,
  },
  {
    key: 'description',
    header: 'Description',
    kind: 'text',
    filter: 'text',
    pdfWidth: 170,
    value: (r) => r.description,
  },
  {
    key: 'customer_name',
    header: 'Customer',
    kind: 'text',
    filter: 'select',
    pdfWidth: 120,
    value: (r) => r.customer_name,
  },
  {
    key: 'site_name',
    header: 'Site',
    kind: 'text',
    filter: 'select',
    pdfWidth: 110,
    value: (r) => r.site_name,
  },
  {
    key: 'status',
    header: 'Status',
    kind: 'status',
    filter: 'select',
    pdfWidth: 86,
    value: (r) => statusWord(r.status),
  },
  {
    key: 'next_due_at',
    header: 'Next due',
    kind: 'date',
    filter: 'none',
    pdfWidth: 78,
    value: (r) => r.next_due_at,
  },
  {
    key: 'last_examined_at',
    header: 'Last examined',
    kind: 'date',
    filter: 'none',
    pdfWidth: 78,
    value: (r) => r.last_examined_at,
  },
  {
    key: 'serial_number',
    header: 'Serial',
    kind: 'mono',
    filter: 'text',
    pdfWidth: 96,
    value: (r) => r.serial_number,
  },
  {
    key: 'category',
    header: 'Category',
    kind: 'text',
    filter: 'text',
    pdfWidth: 92,
    value: (r) => r.category,
  },
  {
    key: 'equipment_class',
    header: 'Class',
    kind: 'text',
    filter: 'text',
    pdfWidth: 74,
    value: (r) => r.equipment_class,
  },
  {
    key: 'swl_kg',
    header: 'SWL (kg)',
    kind: 'num',
    filter: 'number',
    pdfWidth: 64,
    value: (r) => r.swl_kg,
  },
  {
    key: 'model_name',
    header: 'Make / model',
    kind: 'text',
    filter: 'text',
    pdfWidth: 132,
    value: (r) => r.model_name,
  },
];

export const COLUMN_BY_KEY: Record<ColumnKey, ColumnDef> = REGISTER_COLUMNS.reduce(
  (acc, c) => {
    acc[c.key] = c;
    return acc;
  },
  {} as Record<ColumnKey, ColumnDef>
);

/**
 * The opening view.
 *
 * Exactly the seven columns the register showed before this change, so nobody
 * opens the page and finds their register re-arranged. Everything else is one
 * tick away in the Columns panel.
 */
export const DEFAULT_COLUMNS: ColumnKey[] = [
  'photo',
  'asset_tag',
  'description',
  'customer_name',
  'site_name',
  'status',
  'next_due_at',
];

/** localStorage key. Versioned: a renamed column must not restore a broken view. */
export const COLUMN_STORAGE_KEY = 'loler.register.columns.v1';

/**
 * Read a stored column list back, defensively.
 *
 * localStorage is user-editable and survives deployments, so this must never
 * trust its contents: an unknown key, a removed column or a parse failure falls
 * back to the default rather than rendering a table with a hole in it.
 */
export function parseStoredColumns(raw: string | null): ColumnKey[] {
  if (!raw) return DEFAULT_COLUMNS;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return DEFAULT_COLUMNS;
    const keys = parsed.filter(
      (k): k is ColumnKey => typeof k === 'string' && k in COLUMN_BY_KEY
    );
    // A view with nothing ticked would be an untitled list of checkboxes.
    return keys.length > 0 ? keys : DEFAULT_COLUMNS;
  } catch {
    return DEFAULT_COLUMNS;
  }
}

/** Drop columns that cannot be exported, keeping the caller's order. */
export function exportableColumns(keys: ColumnKey[]): ColumnDef[] {
  return keys.filter((k) => k !== 'photo').map((k) => COLUMN_BY_KEY[k]);
}
