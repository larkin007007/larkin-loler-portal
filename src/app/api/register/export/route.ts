import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { openTenantStream, withTenant } from '@/lib/db';
import {
  DEFAULT_COLUMNS,
  exportableColumns,
  REGISTER_COLUMNS,
  type RegisterRow,
} from '@/lib/register-columns';
import {
  EXPORT_MAX_ROWS,
  iterateRegisterRows,
  type RegisterFilter,
} from '@/lib/register-query';
import {
  columnsFrom,
  filterFrom,
  idsFrom,
  sortFrom,
  toRecord,
} from '@/lib/register-params';
import {
  csvHeaderLine,
  csvLine,
  exportFilename,
  toXlsx,
} from '@/lib/register-export';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Vercel: long enough to stream a large register, not the 10 s default. */
export const maxDuration = 60;

/**
 * GET /api/register/export?format=csv|xlsx&cols=...&sort=...&dir=...&q=...
 *
 * The register as a file.
 *
 * The same query the screen runs, in the same order, with the same filter, the
 * same columns — and the same *selection*. That is the point: an export that
 * re-implements the list is an export that will one day disagree with the list,
 * and the disagreement will be found by a customer reading both.
 *
 * TWO SHAPES, CHOSEN BY WHAT WAS ASKED FOR
 *
 *   ids=… present  → exactly those assets, in the view's order. This is "export
 *                    the ones I ticked" and it is what the bulk bar offers.
 *   ids=… absent   → the whole current view, every page of it.
 *
 * CSV STREAMS, XLSX DOES NOT
 * Vercel caps a non-streamed response at 4.5 MB. Measured on the development
 * box: 100,000 assets is 12.3 MB of CSV, so CSV is written to a ReadableStream
 * in batches of 5,000 and has no byte limit. The .xlsx is a zip, which needs its
 * central directory written at the end, so it cannot be pushed through this
 * writer without becoming a streaming zip — for that reason XLSX stays buffered
 * and capped, and the refusal says what to do instead rather than failing 500.
 *
 * AUTHORISATION: staff only, and via RLS inside the tenant transaction — a
 * request with no session gets a 401 and one from another tenant gets an empty
 * spreadsheet, not somebody else's register.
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
  const format = p.format === 'xlsx' ? 'xlsx' : 'csv';

  const columns = exportableColumns(
    columnsFrom(p, REGISTER_COLUMNS.map((c) => c.key), DEFAULT_COLUMNS)
  );

  const baseFilter = filterFrom(p);
  const ids = idsFrom(p);
  const filter: RegisterFilter =
    ids.length > 0 ? { ...baseFilter, ids } : baseFilter;

  const { sort, dir } = sortFrom(p);

  // ---- CSV: streamed, batch by batch -------------------------------------
  if (format === 'csv') {
    const filename = exportFilename('csv', null);

    // The transaction is held open by the stream itself: batches are pulled one
    // round trip at a time, all inside the same BEGIN … ROLLBACK, so every
    // batch runs under the tenant context. release() is called on both the
    // normal and the cancelled path, or the connection leaks.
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
      cancel() {
        // The browser navigated away or cancelled the download. The generator
        // is abandoned; release() above runs when the loop unwinds.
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

  // ---- XLSX: one buffer, so a size guard is needed -----------------------
  const result = await withTenant(tenantOf(user), async (c) => {
    const rows: RegisterRow[] = [];
    for await (const batch of iterateRegisterRows(c, { filter, sort, dir })) {
      rows.push(...batch);
      // Stop one batch past the cap: enough to know it is over, not enough to
      // hold 100,000 rows in memory only to throw them away.
      if (rows.length > EXPORT_MAX_ROWS) {
        return { rows: null, over: true };
      }
    }
    return { rows, over: false };
  });

  if (result.rows === null) {
    return NextResponse.json(
      {
        error: 'too_many_rows',
        limit: EXPORT_MAX_ROWS,
        message:
          `That is more than ${EXPORT_MAX_ROWS.toLocaleString('en-GB')} rows. ` +
          'Excel export is capped there — use CSV for the whole register, or ' +
          'narrow the filter and export in parts.',
      },
      { status: 413, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const body = toXlsx(columns, result.rows);
  const filename = exportFilename('xlsx', null);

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

/* ------------------------------------------------------------------------ */
