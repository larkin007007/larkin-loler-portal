import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { getBrand } from '@/lib/brand';
import { COLUMN_BY_KEY, DEFAULT_COLUMNS, type ColumnKey } from '@/lib/register-columns';
import {
  isSortableKey,
  queryRegister,
  REGISTER_LIMIT,
  type RegisterFilter,
  type SortDir,
} from '@/lib/register-query';
import { renderRegisterPdf } from '@/lib/register-pdf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/register/pdf?ids=a,b,c&cols=...&sort=...&dir=...&q=...
 *
 * The printed sheet.
 *
 * TWO MODES, ONE ROUTE
 *
 *   `ids` present  — the printed sheet is EXACTLY those assets, in the order
 *                    the screen is showing them. This is what the "print the
 *                    selected" button sends: the administrator has ticked
 *                    boxes and drawn a line round something, and what comes out
 *                    of the printer must be that line, not the whole register.
 *   `ids` absent   — the whole current view: the filter, the sort, the
 *                    columns. The same rows the screen is showing, capped the
 *                    same way, so a print of "everything overdue at Harcourt"
 *                    can be produced from the register page without ticking
 *                    two hundred boxes.
 *
 * ORDER PRESERVED. When ids are given, the order of those ids is the order of
 * the rows: the query sorts by the screen's sort, and the caller has already
 * applied that sort to what they see. Passing ids in screen order and letting
 * the database re-sort them would be the same set in a different order, which
 * is exactly the kind of thing that makes somebody distrust a printout.
 */
export async function GET(req: Request): Promise<Response> {
  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const url = new URL(req.url);
  const p = url.searchParams;

  const requestedCols = (p.get('cols') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((k): k is ColumnKey => k in COLUMN_BY_KEY);
  const columns = (requestedCols.length > 0 ? requestedCols : DEFAULT_COLUMNS).map(
    (k) => COLUMN_BY_KEY[k]
  );

  const ids = (p.get('ids') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s))
    .slice(0, REGISTER_LIMIT);

  const filter: RegisterFilter = {
    q: p.get('q') ?? undefined,
    customerId: p.get('customerId') ?? undefined,
    siteId: p.get('siteId') ?? undefined,
    status: p.get('status') ?? undefined,
    category: p.get('category') ?? undefined,
    equipmentClass: p.get('equipmentClass') ?? undefined,
    swlMin: numberOrUndefined(p.get('swlMin')),
    swlMax: numberOrUndefined(p.get('swlMax')),
  };

  const sortParam = p.get('sort') ?? undefined;
  const sort = isSortableKey(sortParam) ? sortParam : undefined;
  const dir: SortDir = p.get('dir') === 'desc' ? 'desc' : 'asc';

  const { rows, truncated } = await withTenant(tenantOf(user), (c) =>
    queryRegister(c, { filter, sort, dir })
  );

  // `ids` selects the rows but keeps the query's order. Not the order they
  // were listed in the URL: that is the set, and the sort is the order.
  const selected =
    ids.length > 0 ? rows.filter((r) => ids.includes(r.id)) : rows;

  const brand = await getBrand(user);

  // A sentence describing what this sheet is a subset of, printed at the top.
  // A loose page that does not say "overdue, Harcourt Logistics" is a page that
  // gets filed in the wrong place.
  const parts: string[] = [];
  if (ids.length > 0) parts.push(`${selected.length} selected`);
  if (filter.status) parts.push(`status: ${filter.status.replace(/_/g, ' ')}`);
  if (filter.q) parts.push(`matching "${filter.q.slice(0, 40)}"`);
  if (filter.category) parts.push(`category: ${filter.category}`);
  if (filter.equipmentClass) parts.push(`class: ${filter.equipmentClass}`);
  if (filter.swlMin !== undefined) parts.push(`SWL ≥ ${filter.swlMin} kg`);
  if (filter.swlMax !== undefined) parts.push(`SWL ≤ ${filter.swlMax} kg`);
  if (truncated) parts.push(`first ${REGISTER_LIMIT} rows`);

  const bytes = await renderRegisterPdf({
    columns,
    rows: selected,
    organisationName: brand.organisationName ?? 'LOLER Portal',
    filterSummary: parts.length > 0 ? parts.join(' · ') : null,
    title: 'Asset register',
  });

  const stamp = new Date().toISOString().slice(0, 10);
  const filename = `asset-register-${stamp}.pdf`;

  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      // inline so the browser opens the print dialog on the sheet rather than
      // dropping a file in the downloads folder and leaving the person to find
      // it. Ctrl+P from the viewer prints it.
      'Content-Disposition': `inline; filename="${filename}"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

function numberOrUndefined(v: string | null): number | undefined {
  if (v === null || v.trim() === '') return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}
