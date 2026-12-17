import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { openTenantStream, withTenant } from '@/lib/db';
import { exportableColumns, type ColumnKey } from '@/lib/register-columns';
import {
  csvHeaderLine,
  csvLine,
  exportFilename,
  toXlsx,
} from '@/lib/register-export';
import { portalColumnFilterAllowed, PORTAL_ALL } from '@/lib/portal-columns';
import {
  EXPORT_MAX_ROWS,
  iterateRegisterRows,
  type RegisterFilter,
  type SortDir,
} from '@/lib/register-query';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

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
 * The customer scope is applied by RLS in the tenant transaction — a
 * customer_viewer's session sets app.customer_id, and assets_select_tenant reads
 * it. There is no customer_id parameter here for the same reason it does not
 * exist on the portal page: a customer has one customer. There is no `ids`
 * parameter either: a customer does not tick boxes.
 *
 * Paging does not apply: the CSV is the WHOLE filtered list, every page of it,
 * because "download my equipment" means all of it. CSV streams (no byte limit);
 * XLSX is buffered and capped, and says so if it is over.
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

  // The narrowing queryPortalAssets() applies: no customerId, no category, no
  // SWL, no selection.
  const filter: RegisterFilter = {
    q: p.get('q') ?? undefined,
    siteId: p.get('siteId') ?? undefined,
    status: p.get('status') ?? undefined,
  };

  const filename = exportFilename(format, null);

  if (format === 'csv') {
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const encoder = new TextEncoder();
        const { stream: rows, release } = await openTenantStream(
          tenantOf(user),
          (c) => iterateRegisterRows(c, { filter, sort, dir })
        );
        try {
          controller.enqueue(encoder.encode(csvHeaderLine(columns)));
          for await (const batch of rows) {
            let chunk = '';
            for (const r of batch) chunk += csvLine(columns, r);
            controller.enqueue(encoder.encode(chunk));
          }
          controller.close();
        } catch (err) {
          controller.error(err);
        } finally {
          await release();
        }
      },
    });

    return new NextResponse(stream, {
      status: 200,
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const result = await withTenant(tenantOf(user), async (c) => {
    const rows = [];
    for await (const batch of iterateRegisterRows(c, { filter, sort, dir })) {
      rows.push(...batch);
      if (rows.length > EXPORT_MAX_ROWS) return { rows: null };
    }
    return { rows };
  });

  if (result.rows === null) {
    return NextResponse.json(
      {
        error: 'too_many_rows',
        limit: EXPORT_MAX_ROWS,
        message:
          `That is more than ${EXPORT_MAX_ROWS.toLocaleString('en-GB')} rows. ` +
          'Excel export is capped there — use CSV for the whole list, or narrow ' +
          'the search and export in parts.',
      },
      { status: 413, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const body = toXlsx(columns, result.rows);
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
