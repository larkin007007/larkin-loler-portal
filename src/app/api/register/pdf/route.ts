import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { openTenantStream } from '@/lib/db';
import { getBrand } from '@/lib/brand';
import {
  DEFAULT_COLUMNS,
  exportableColumns,
  REGISTER_COLUMNS,
} from '@/lib/register-columns';
import { iterateRegisterRows, type RegisterFilter } from '@/lib/register-query';
import {
  columnsFrom,
  excludeIdsFrom,
  filterFrom,
  idsFrom,
  sortFrom,
  toRecord,
} from '@/lib/register-params';
import { renderRegisterPdf } from '@/lib/register-pdf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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
 *                    columns — every page of it, not just the page on screen.
 *                    A print of "everything overdue at Harcourt" should be all
 *                    of it, because a printed list that silently stopped at the
 *                    first hundred is a list somebody will sign.
 *
 * ORDER PRESERVED. The query sorts by the screen's sort, so the ids that were
 * ticked across pages arrive in the order the screen would have shown them.
 *
 * A CAP, AND A VISIBLE ONE. A PDF is built in memory and pdf-lib holds every
 * page at once, so there is a hard ceiling on rows. If the selection is over it,
 * the response is a 413 with a sentence naming the limit — not a 500, and not a
 * quietly truncated document.
 */
export async function GET(req: Request): Promise<Response> {
  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const p = toRecord(new URL(req.url).searchParams);

  const columns = exportableColumns(
    columnsFrom(p, REGISTER_COLUMNS.map((c) => c.key), DEFAULT_COLUMNS)
  ).map((c) => ({ ...c, value: c.value }));

  const baseFilter = filterFrom(p);
  const ids = idsFrom(p);
  const excludeIds = excludeIdsFrom(p);
  // Three shapes:
  //   ids given            → exactly those assets (the ticked selection)
  //   ids absent, excludes → the whole view minus what was ticked back off
  //   neither              → the whole view
  const filter: RegisterFilter =
    ids.length > 0
      ? { ...baseFilter, ids }
      : excludeIds.length > 0
        ? { ...baseFilter, excludeIds }
        : baseFilter;

  const { sort, dir } = sortFrom(p);

  // Pull the rows inside the tenant transaction, stopping just past the cap.
  const { rows, over } = await (async () => {
    const { stream, release } = await openTenantStream(tenantOf(user), (c) =>
      iterateRegisterRows(c, { filter, sort, dir }, PDF_BATCH)
    );
    try {
      const out = [];
      for await (const batch of stream) {
        out.push(...batch);
        if (out.length > PDF_MAX_ROWS) return { rows: out, over: true };
      }
      return { rows: out, over: false };
    } finally {
      await release();
    }
  })();

  if (over) {
    return NextResponse.json(
      {
        error: 'too_many_rows',
        limit: PDF_MAX_ROWS,
        message:
          `That is more than ${PDF_MAX_ROWS.toLocaleString('en-GB')} rows for one printed sheet. ` +
          'Narrow the filter, or use CSV for the whole register and print from that.',
      },
      { status: 413, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const brand = await getBrand(user);

  // A sentence describing what this sheet is a subset of, printed at the top.
  // A loose page that does not say "overdue, Harcourt Logistics" is a page that
  // gets filed in the wrong place.
  const parts: string[] = [];
  if (ids.length > 0) parts.push(`${rows.length} selected`);
  else if (excludeIds.length > 0)
    parts.push(`all matching, ${excludeIds.length} excluded`);
  if (baseFilter.status) parts.push(`status: ${baseFilter.status.replace(/_/g, ' ')}`);
  if (baseFilter.q) parts.push(`matching "${baseFilter.q.slice(0, 40)}"`);
  if (baseFilter.category) parts.push(`category: ${baseFilter.category}`);
  if (baseFilter.equipmentClass) parts.push(`class: ${baseFilter.equipmentClass}`);
  if (baseFilter.swlMin !== undefined) parts.push(`SWL ≥ ${baseFilter.swlMin} kg`);
  if (baseFilter.swlMax !== undefined) parts.push(`SWL ≤ ${baseFilter.swlMax} kg`);

  const bytes = await renderRegisterPdf({
    columns,
    rows,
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
      'Content-Disposition': `inline; filename="${filename}"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

/**
 * A printed sheet is a document to read, not a data dump. 5,000 rows is about
 * 110 A4 landscape pages — already more than anybody prints — and the ceiling
 * exists because pdf-lib holds every page in memory.
 */
const PDF_MAX_ROWS = 5000;
const PDF_BATCH = 1000;
