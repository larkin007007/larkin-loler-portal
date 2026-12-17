import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import {
  COLUMN_BY_KEY,
  DEFAULT_COLUMNS,
  exportableColumns,
  type ColumnKey,
} from '@/lib/register-columns';
import {
  isSortableKey,
  queryRegister,
  type RegisterFilter,
  type SortDir,
} from '@/lib/register-query';
import { exportFilename, toCsv, toXlsx } from '@/lib/register-export';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/register/export?format=csv|xlsx&cols=...&sort=...&dir=...&q=...
 *
 * The register as a file.
 *
 * The same query the screen runs, in the same order, with the same filter and
 * the same columns. That is the point: an export that re-implements the list is
 * an export that will one day disagree with the list, and the disagreement will
 * be found by a customer reading both.
 *
 * WHY NOT A SERVER ACTION
 * A server action returns a value into React; it cannot make the browser save a
 * file with a filename. This is a plain GET with Content-Disposition, which is
 * what a download is.
 *
 * AUTHORISATION: staff only, and via RLS inside withTenant — a request with no
 * session gets a 401 and one from another tenant gets an empty spreadsheet, not
 * somebody else's register.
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

  const format = p.get('format') === 'xlsx' ? 'xlsx' : 'csv';

  // Which columns. Unknown keys are dropped, not rejected. A URL with no
  // `cols` falls back to the default view so a hand-typed link still works.
  const requestedCols = (p.get('cols') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((k): k is ColumnKey => k in COLUMN_BY_KEY);

  const columns = exportableColumns(
    requestedCols.length > 0 ? requestedCols : DEFAULT_COLUMNS
  );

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

  const { rows } = await withTenant(tenantOf(user), (c) =>
    queryRegister(c, { filter, sort, dir })
  );

  const filename = exportFilename(format, p.get('customerId') ? null : null);

  if (format === 'xlsx') {
    const body = toXlsx(columns, rows);
    return new NextResponse(new Uint8Array(body), {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(body.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const csv = toCsv(columns, rows);
  return new NextResponse(csv, {
    status: 200,
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(Buffer.byteLength(csv, 'utf8')),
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
