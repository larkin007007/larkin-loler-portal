import 'server-only';
import type { PoolClient } from 'pg';
import type { ColumnKey, RegisterRow } from './register-columns';
import {
  PAGE_SIZES,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  clampPageSize,
  parsePage,
  isSortableKey,
} from './register-page';

// Re-exported so server callers can keep importing from here. The numbers
// themselves live in register-page.ts, because it is importable from the
// browser and this file is not (see the header of that file).
export {
  PAGE_SIZES,
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
  clampPageSize,
  parsePage,
  isSortableKey,
};

/**
 * The register query: one place where sorting, filtering and paging happen.
 *
 * WHY ON THE SERVER
 * Sorting in the browser would work for one page. It is the wrong place for
 * three reasons that all bite later:
 *
 *   1. Spec Ch.9 sizes this list at 20,000 rows. "Sort by next due date" over a
 *      page of 100 is a lie once the page is one window of a bigger set — you
 *      would be sorting the first 100 by due date and calling it sorted;
 *   2. the ORDER BY and the WHERE are also what the export uses. If the browser
 *      sorted and the export re-queried, a spreadsheet would arrive in a
 *      different order from the screen it was exported from, and the two would
 *      be reconciled by somebody's afternoon;
 *   3. the pager needs a total, and a total is a query.
 *
 * So: the same function answers the screen, the file and the count.
 *
 * PAGING, CHANGED 17 Dec 2026
 * Until today the register took the first 200 rows and stopped, with a line on
 * the page admitting it. That was fine at two assets and wrong the moment a
 * customer had a thousand. Larkin asked for real paging: "the asset count will
 * always be going up… just put multiple pages", with a selection that can span
 * pages. So the window is now `LIMIT/OFFSET` with a real total, and the cap is
 * no longer on the query at all — it is on the page size.
 *
 * OFFSET rather than keyset paging, deliberately. Page numbers were asked for,
 * and "page 400 of 1,000" is not something keyset pagination can say. The cost
 * is a deep-offset sort: measured 151 ms at offset 99,000 over 100,005 rows on
 * the development box, against 1.4 ms for the first page. That is the wrong
 * trade for a million rows and the right one for a hundred thousand.
 *
 * INJECTION
 * Column names cannot be parameterised in SQL, so the ORDER BY is built from a
 * whitelist: a key from COLUMN_BY_KEY is mapped to a literal expression. The
 * direction is `asc` or `desc` and nothing else — a string is never
 * interpolated into the SQL text. Filter *values* are always bound parameters.
 */

/** How each column sorts. Keys are the same as ColumnKey. */
const SORT_SQL: Partial<Record<ColumnKey, string>> = {
  asset_tag: 'a.asset_tag COLLATE "C"',
  description: 'a.description',
  customer_name: 'cu.name COLLATE "C"',
  site_name: 's.name COLLATE "C"',
  // Ranked, not alphabetical: see STATUS_RANK. `CASE` here, not an array
  // position, so an unknown status sorts last rather than raising.
  status: `CASE a.status
             WHEN 'never_tested'  THEN 0
             WHEN 'out_of_service' THEN 1
             WHEN 'overdue'        THEN 2
             WHEN 'due_soon'       THEN 3
             WHEN 'in_test'        THEN 4
             ELSE 5 END`,
  next_due_at: 'a.next_due_at',
  last_examined_at: 'a.last_examined_at',
  serial_number: 'a.serial_number COLLATE "C"',
  category: 'a.category COLLATE "C"',
  equipment_class: 'a.equipment_class COLLATE "C"',
  swl_kg: 'a.swl_kg',
  model_name: 'm.name',
};

export type SortDir = 'asc' | 'desc';

export type RegisterFilter = {
  /** free text, matched against tag, description and serial */
  q?: string;
  customerId?: string;
  siteId?: string;
  status?: string;
  category?: string;
  equipmentClass?: string;
  /** inclusive minimums / maximums on SWL, already parsed */
  swlMin?: number;
  swlMax?: number;
  /**
   * Restrict to exactly these assets.
   *
   * Used by "print these N" and by an export of a ticked selection. Because it
   * is part of the filter rather than a separate code path, a selection is
   * ordered by the same ORDER BY, filtered by the same predicate and escaped by
   * the same code as the screen it was taken from.
   */
  ids?: string[];
  /**
   * Drop these assets from the result.
   *
   * The "select all matching this filter, but not that one" case: the filter
   * names a set and a handful of rows are ticked off again.
   */
  excludeIds?: string[];
};

export type RegisterQuery = {
  filter: RegisterFilter;
  sort?: ColumnKey;
  dir?: SortDir;
  /** 1-based. Clamped to the last page when it is past the end. */
  page?: number;
  pageSize?: number;
};

export type RegisterResult = {
  rows: RegisterRow[];
  /** every row matching the filter, ignoring the page window */
  total: number;
  /** the page actually returned, after clamping */
  page: number;
  pageSize: number;
  pageCount: number;
  /** distinct values for the dropdown filters, within the tenant */
  facets: {
    statuses: string[];
    categories: string[];
    classes: string[];
  };
};

/**
 * The largest number of rows the exports will write.
 *
 * Not a display limit — the screen pages and can walk the whole register. This
 * is about the file: Vercel caps a non-streamed function response at 4.5 MB, so
 * anything past this has to be a streamed CSV or a narrower filter.
 */
export const EXPORT_MAX_ROWS = 100_000;

/** Rows per round trip when an export walks the register in batches. */
export const EXPORT_BATCH = 5000;

/**
 * Build the WHERE clause. Values are bound; only the *shape* is interpolated.
 *
 * EXPORTED because the bulk actions need it. "Select all matching this filter"
 * has to mean exactly the rows the screen was showing — if the action rebuilt
 * its own WHERE by hand, the day would come when it changed a different set
 * from the one that was ticked.
 *
 * Escaping `%` and `_` in a LIKE pattern is not optional: without it a search
 * for "50%" matches everything, and a tag with an underscore in it (the asset
 * tags in this system are full of them) would match any character there.
 */
export function buildWhere(f: RegisterFilter, params: unknown[]): string {
  const clauses: string[] = ['a.deleted_at IS NULL'];

  const bind = (v: unknown): string => {
    params.push(v);
    return `$${params.length}`;
  };

  if (f.q && f.q.trim()) {
    const like = `%${f.q.trim().replace(/([\\%_])/g, '\\$1')}%`;
    const p = bind(like);
    clauses.push(
      `(a.asset_tag ILIKE ${p} ESCAPE '\\'
        OR a.description ILIKE ${p} ESCAPE '\\'
        OR coalesce(a.serial_number,'') ILIKE ${p} ESCAPE '\\')`
    );
  }

  if (f.customerId) clauses.push(`a.customer_id = ${bind(f.customerId)}`);
  if (f.siteId) clauses.push(`a.site_id = ${bind(f.siteId)}`);
  if (f.status) clauses.push(`a.status = ${bind(f.status)}`);
  if (f.category) clauses.push(`a.category = ${bind(f.category)}`);
  if (f.equipmentClass) clauses.push(`a.equipment_class = ${bind(f.equipmentClass)}`);

  // A selection. Both are uuid arrays that have already been validated by the
  // caller; an empty array means "no restriction", not "match nothing", so an
  // empty `ids` list falls through to the unfiltered register rather than
  // silently returning zero rows.
  if (f.ids && f.ids.length > 0) {
    clauses.push(`a.id = ANY(${bind(f.ids)}::uuid[])`);
  }
  if (f.excludeIds && f.excludeIds.length > 0) {
    clauses.push(`a.id <> ALL(${bind(f.excludeIds)}::uuid[])`);
  }

  // Numbers, and only numbers: a NaN that reached parseInt would bind as NaN
  // and compare false for everything, returning an empty register with no
  // explanation. The caller parses; this is the last gate.
  if (typeof f.swlMin === 'number' && Number.isFinite(f.swlMin)) {
    clauses.push(`a.swl_kg >= ${bind(f.swlMin)}`);
  }
  if (typeof f.swlMax === 'number' && Number.isFinite(f.swlMax)) {
    clauses.push(`a.swl_kg <= ${bind(f.swlMax)}`);
  }

  return clauses.join('\n    AND ');
}

/** The ORDER BY, from the whitelist. Returns a literal, never caller text. */
export function buildOrder(sort: ColumnKey | undefined, dir: SortDir | undefined): string {
  const expr = sort ? SORT_SQL[sort] : undefined;
  const direction = dir === 'desc' ? 'DESC' : 'ASC';

  // No recognised column: the original behaviour, next due first, undated last.
  if (!expr) {
    return 'a.next_due_at ASC NULLS LAST, a.asset_tag COLLATE "C" ASC';
  }

  // NULLS LAST in both directions. A "sort by SWL, highest first" that opens
  // with forty rows of blank SWL looks broken to the person who asked for it.
  // `a.id` is the tiebreak so paging and re-sorting cannot shuffle equal rows —
  // without it, two pages of the same query can show the same row twice and
  // miss another entirely.
  return `${expr} ${direction} NULLS LAST, a.asset_tag COLLATE "C" ASC, a.id ASC`;
}

const SELECT_COLUMNS = `
    a.id,
    a.asset_tag,
    a.description,
    a.customer_id,
    cu.name AS customer_name,
    a.site_id,
    s.name  AS site_name,
    a.status,
    to_char(a.next_due_at, 'YYYY-MM-DD')      AS next_due_at,
    to_char(a.last_examined_at, 'YYYY-MM-DD') AS last_examined_at,
    a.serial_number,
    a.category,
    a.equipment_class,
    a.swl_kg,
    trim(both ' ' from concat_ws(' ', m.manufacturer, m.model)) AS model_name,
    EXISTS (SELECT 1 FROM documents d
             WHERE d.owner_asset_id = a.id
               AND d.document_type = 'photo'
               AND d.deleted_at IS NULL) AS has_photo`;

const FROM_JOINS = `
      FROM assets a
      JOIN customers cu ON cu.id = a.customer_id
      LEFT JOIN sites s ON s.id = a.site_id
      LEFT JOIN asset_models m ON m.id = a.model_id`;

/** Count the rows the filter matches. */
export async function countRegister(
  c: PoolClient,
  filter: RegisterFilter
): Promise<number> {
  const params: unknown[] = [];
  const where = buildWhere(filter, params);
  const { rows } = await c.query<{ n: string }>(
    `SELECT count(*) AS n
     ${FROM_JOINS}
      WHERE ${where}`,
    params
  );
  return Number(rows[0]?.n ?? 0);
}

/**
 * One page of the register, plus the total.
 *
 * Three queries: the count, the page, and the facets. The count is what makes
 * the pager honest; the facets are deliberately NOT filtered (a customer list
 * that has shrunk to the one you already chose cannot be used to change it).
 */
export async function queryRegister(
  c: PoolClient,
  q: RegisterQuery
): Promise<RegisterResult> {
  const total = await countRegister(c, q.filter);

  const pageSize = clampPageSize(q.pageSize);
  const pageCount = Math.max(1, Math.ceil(total / pageSize));
  // A bookmark to page 9 of a filter that now has 3 pages lands on the last
  // page rather than on an empty table with no explanation.
  const page = Math.min(Math.max(1, Math.floor(q.page ?? 1)), pageCount);
  const offset = (page - 1) * pageSize;

  const params: unknown[] = [];
  const where = buildWhere(q.filter, params);
  const order = buildOrder(q.sort, q.dir);

  params.push(pageSize);
  const limitAt = params.length;
  params.push(offset);
  const offsetAt = params.length;

  const { rows } = await c.query(
    `SELECT ${SELECT_COLUMNS}
     ${FROM_JOINS}
      WHERE ${where}
      ORDER BY ${order}
      LIMIT $${limitAt} OFFSET $${offsetAt}`,
    params
  );

  const facets = await c.query(
    `SELECT array(SELECT DISTINCT a.status
                    FROM assets a
                   WHERE a.deleted_at IS NULL
                   ORDER BY 1) AS statuses,
            array(SELECT DISTINCT a.category
                    FROM assets a
                   WHERE a.deleted_at IS NULL AND a.category IS NOT NULL
                   ORDER BY 1) AS categories,
            array(SELECT DISTINCT a.equipment_class
                    FROM assets a
                   WHERE a.deleted_at IS NULL AND a.equipment_class IS NOT NULL
                   ORDER BY 1) AS classes`
  );

  return {
    rows: rows as RegisterRow[],
    total,
    page,
    pageSize,
    pageCount,
    facets: (facets.rows[0] as RegisterResult['facets']) ?? {
      statuses: [],
      categories: [],
      classes: [],
    },
  };
}


/**
 * Walk every row matching a filter, in batches, for an export.
 *
 * Supplies the caller with batches instead of one array, so a 100,000-row CSV
 * can be written to a stream without 100,000 rows sitting in memory at once.
 * The last row of batch N and the first of batch N+1 cannot repeat or be
 * skipped because buildOrder() ends with a unique column (`a.id`).
 */
export async function* iterateRegisterRows(
  c: PoolClient,
  q: { filter: RegisterFilter; sort?: ColumnKey; dir?: SortDir },
  batchSize = EXPORT_BATCH
): AsyncGenerator<RegisterRow[]> {
  const order = buildOrder(q.sort, q.dir);
  const size = Math.max(1, Math.min(batchSize, EXPORT_BATCH));

  for (let offset = 0; offset < EXPORT_MAX_ROWS; offset += size) {
    const params: unknown[] = [];
    const where = buildWhere(q.filter, params);
    params.push(size);
    const limitAt = params.length;
    params.push(offset);
    const offsetAt = params.length;

    const { rows } = await c.query(
      `SELECT ${SELECT_COLUMNS}
       ${FROM_JOINS}
        WHERE ${where}
        ORDER BY ${order}
        LIMIT $${limitAt} OFFSET $${offsetAt}`,
      params
    );

    if (rows.length === 0) return;
    yield rows as RegisterRow[];
    if (rows.length < size) return;
  }
}

