import 'server-only';
import type { PoolClient } from 'pg';
import type { ColumnKey, RegisterRow } from './register-columns';

/**
 * The register query: one place where sorting and filtering happen.
 *
 * WHY ON THE SERVER
 * The register is capped at 200 rows today, so sorting in the browser would
 * work. It is the wrong place to put it, for two reasons that both bite later:
 *
 *   1. Spec Ch.9 sizes this list at 20,000 rows. "Sort by next due date" over a
 *      page of 200 is a lie once the page is one horizon of a bigger set — you
 *      would be sorting the first 200 by due date and calling it sorted;
 *   2. the ORDER BY and the WHERE are also what the export uses. If the browser
 *      sorted and the export re-queried, a spreadsheet would arrive in a
 *      different order from the screen it was exported from, and the two would
 *      be reconciled by somebody's afternoon.
 *
 * So: the same function answers the screen and the file.
 *
 * INJECTION
 * Column names cannot be parameterised in SQL, so the ORDER BY is built from a
 * whitelist: a key from COLUMN_BY_KEY is mapped to a literal expression. The
 * direction is `asc` or `desc` and nothing else — a string is never
 * interpolated into the SQL text. Filter *values* are always bound parameters.
 */

/** How each column sorts. Keys are the same as ColumnKey. */
const SORT_SQL: Partial<Record<ColumnKey, string>> = {
  asset_tag: "a.asset_tag COLLATE \"C\"",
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
};

export type RegisterQuery = {
  filter: RegisterFilter;
  sort?: ColumnKey;
  dir?: SortDir;
  /** rows to return; the register caps at 200 until it is virtualised */
  limit?: number;
};

export type RegisterResult = {
  rows: RegisterRow[];
  /** true when the 200-row cap cut the result short — the page says so */
  truncated: boolean;
  /** distinct values for the dropdown filters, within the tenant */
  facets: {
    statuses: string[];
    categories: string[];
    classes: string[];
  };
};

/** The register's cap. Ch.9 wants virtualisation; until then this is honest. */
export const REGISTER_LIMIT = 200;

/**
 * Build the WHERE clause. Values are bound; only the *shape* is interpolated.
 *
 * Escaping `%` and `_` in a LIKE pattern is not optional: without it a search
 * for "50%" matches everything, and a tag with an underscore in it (the asset
 * tags in this system are full of them) would match any character there.
 */
function buildWhere(f: RegisterFilter, params: unknown[]): string {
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
function buildOrder(sort: ColumnKey | undefined, dir: SortDir | undefined): string {
  const expr = sort ? SORT_SQL[sort] : undefined;
  const direction = dir === 'desc' ? 'DESC' : 'ASC';

  // No recognised column: the original behaviour, next due first, undated last.
  if (!expr) {
    return 'a.next_due_at ASC NULLS LAST, a.asset_tag COLLATE "C" ASC';
  }

  // NULLS LAST in both directions. A "sort by SWL, highest first" that opens
  // with forty rows of blank SWL looks broken to the person who asked for it.
  // `a.id` is the tiebreak so paging and re-sorting cannot shuffle equal rows.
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

/**
 * Run the register query.
 *
 * The caller supplies the transaction, so this cannot be tricked into running
 * outside the tenant context — RLS is set on that connection by withTenant().
 */
export async function queryRegister(
  c: PoolClient,
  q: RegisterQuery
): Promise<RegisterResult> {
  const params: unknown[] = [];
  const where = buildWhere(q.filter, params);
  const order = buildOrder(q.sort, q.dir);
  const limit = Math.min(q.limit ?? REGISTER_LIMIT, REGISTER_LIMIT);

  // One extra row: if it comes back, the cap cut the list and the page must
  // say "showing the first 200 of more" rather than presenting 200 as the lot.
  params.push(limit + 1);
  const { rows } = await c.query(
    `SELECT ${SELECT_COLUMNS}
     ${FROM_JOINS}
      WHERE ${where}
      ORDER BY ${order}
      LIMIT $${params.length}`,
    params
  );

  const truncated = rows.length > limit;
  const out = (truncated ? rows.slice(0, limit) : rows) as RegisterRow[];

  // The dropdown values. Deliberately NOT filtered by the current filter: a
  // customer list that shrinks to the one you already chose cannot be changed.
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
    rows: out,
    truncated,
    facets: (facets.rows[0] as RegisterResult['facets']) ?? {
      statuses: [],
      categories: [],
      classes: [],
    },
  };
}

/**
 * Is this a sortable column? Anything else is ignored rather than rejected —
 * a stale bookmark with ?sort=old_column should render the register, not a 400.
 */
export function isSortableKey(v: string | undefined): v is ColumnKey {
  return Boolean(v && v in SORT_SQL);
}
