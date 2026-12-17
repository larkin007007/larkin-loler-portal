import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { exportableColumns, type ColumnKey } from '@/lib/register-columns';
import { exportFilename, toCsv, toXlsx } from '@/lib/register-export';
import { portalColumnFilterAllowed, PORTAL_ALL } from '@/lib/portal-columns';
import { queryPortalAssets } from '@/lib/portal-query';
import type { SortDir } from '@/lib/register-query';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/portal/export?format=csv|xlsx&cols=...&sort=...&q=...
 *
 * The customer's asset list as a file.
 *
 * A separate route from /api/register/export rather than one route with a role
 * check inside it. Two URLs is one less way to get the authorisation wrong: this
 * one refuses staff (they have the register), and the register one refuses
 * customers. If they shared a route, a future edit to the role test would open
 * one through the other.
 *
 * The customer scope is applied by RLS in withTenant — a customer_viewer's
 * session sets app.customer_id, and assets_select_tenant reads it. There is no
 * customer_id parameter here for the same reason it does not exist on the
 * portal page: a customer has one customer.
 */
export async function GET(req: Request): Promise<Response> {
  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }
  // Staff belong on the register export. 404 rather than 403: this URL is not
  // part of the internal product, and confirming it exists tells nobody
  // anything useful (Ch.13's convention throughout).
  if (isStaff(user.role)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const p = new URL(req.url).searchParams;
  const format = p.get('format') === 'xlsx' ? 'xlsx' : 'csv';

  const requested = (p.get('cols') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((k): k is ColumnKey => portalColumnFilterAllowed(k as ColumnKey));

  const columns = exportableColumns(
    requested.length > 0 ? requested : PORTAL_ALL.slice(0, 4)
  );

  const sortRaw = p.get('sort') ?? undefined;
  const sort =
    sortRaw && portalColumnFilterAllowed(sortRaw as ColumnKey)
      ? (sortRaw as ColumnKey)
      : undefined;
  const dir: SortDir = p.get('dir') === 'desc' ? 'desc' : 'asc';

  const { rows } = await withTenant(tenantOf(user), (c) =>
    queryPortalAssets(c, {
      filter: {
        q: p.get('q') ?? undefined,
        siteId: p.get('siteId') ?? undefined,
        status: p.get('status') ?? undefined,
      },
      sort,
      dir,
    })
  );

  const filename = exportFilename(format, null);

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
