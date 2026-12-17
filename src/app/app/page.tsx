import { Suspense } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { queryRegister } from '@/lib/register-query';
import {
  filterFrom,
  hasFilter as anyFilter,
  sortFrom,
  toRecord,
  windowFrom,
  type RawParams,
} from '@/lib/register-params';
import { RegisterTable } from './RegisterTable';

/**
 * The asset register.
 *
 * Spec Ch.9, the first line of the administrator's screens: "20,000 rows,
 * virtualised. Search, saved filters, column config, bulk select, keyboard
 * navigation, CSV export. The workhorse."
 *
 * This page is a thin shell around the query: it reads the URL, runs one SQL
 * query, and hands the rows to the table. Everything interactive is in
 * RegisterTable, because everything interactive is a client concern — but the
 * SORT, the FILTER and the PAGE are not, and they happen in the database (see
 * lib/register-query.ts for why).
 *
 * THE URL IS THE STATE
 * `?q=`, `?status=`, `?customerId=`, `?sort=`, `?dir=`, `?page=`, `?pageSize=` —
 * all read here, all passed to the same query the CSV, Excel and PDF endpoints
 * use. A filtered register is therefore a link somebody can send, and the file
 * somebody downloads is provably the same rows as the screen it came from.
 *
 * PAGED, NOT CAPPED — changed 17 Dec 2026
 * The register used to take the first 200 rows and stop. It now pages: the
 * query returns a window and a total, and the table has a pager. Larkin asked
 * for it in these words: "the asset count will always be going up so potentially
 * require 100k… just put multiple pages, with the option to select all from the
 * current page as well as all pages."
 *
 * Still not virtualised: a page is 100 rows, which renders comfortably. The
 * 20,000-row virtual table Ch.9 describes is a different piece of work and this
 * page no longer needs it to be honest.
 */

export default async function AppHome({
  searchParams,
}: {
  searchParams: Promise<RawParams>;
}) {
  const user = await requireStaff();
  const admin = isAdmin(user.role);
  const sp = toRecord(await searchParams);

  const filter = filterFrom(sp);
  const { sort, dir } = sortFrom(sp);
  const { page, pageSize } = windowFrom(sp);

  const { result, customers, sites } = await withTenant(
    tenantOf(user),
    async (c) => {
      const r = await queryRegister(c, { filter, sort, dir, page, pageSize });

      // The bulk-action dropdowns need every customer and site in the tenant.
      // They are NOT filtered by the current view: a dropdown that only offers
      // the customer already chosen cannot be used to change it.
      const cu = await c.query<{ id: string; name: string }>(
        `SELECT id, name FROM customers ORDER BY name COLLATE "C"`
      );
      const si = await c.query<{ id: string; name: string; customer_id: string }>(
        `SELECT id, name, customer_id FROM sites ORDER BY name COLLATE "C"`
      );

      return { result: r, customers: cu.rows, sites: si.rows };
    }
  );

  const filtered = anyFilter(filter);
  const firstOnPage = result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const lastOnPage = Math.min(result.page * result.pageSize, result.total);

  return (
    <Shell nav={staffNav(user)} title="Asset register" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Asset register
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
        {result.total === 0
          ? filtered
            ? 'No assets match the filter.'
            : 'This organisation has no assets yet.'
          : `${result.total.toLocaleString('en-GB')} asset${
              result.total === 1 ? '' : 's'
            }${filtered ? ' match the filter' : ' in this organisation'} — showing ${
              firstOnPage === lastOnPage
                ? firstOnPage.toLocaleString('en-GB')
                : `${firstOnPage.toLocaleString('en-GB')}–${lastOnPage.toLocaleString('en-GB')}`
            }`}
        {result.total > 0 ? '. ' : ' '}
        Click a column heading to sort. Tick the boxes to work on several at once.
      </p>

      {/* Every staff role may add an asset. Migration 014 widened the INSERT
          policy to include examiners: the person standing at a piece of
          equipment that is not on the register is the person best placed to
          record it. The page still calls requireStaff(), and the database
          still refuses anyone else. */}
      <p style={{ margin: '0 0 16px' }}>
        <Link href="/app/assets/new" className="btn btn-primary">
          Add asset
        </Link>
      </p>

      {/* useSearchParams() in the table needs a Suspense boundary or Next
          opts the whole route into client-side rendering. */}
      <Suspense
        fallback={
          <div className="card" style={{ padding: 40, textAlign: 'center' }}>
            <p className="muted" style={{ margin: 0 }}>
              Loading the register…
            </p>
          </div>
        }
      >
        <RegisterTable
          rows={result.rows}
          total={result.total}
          page={result.page}
          pageCount={result.pageCount}
          pageSize={result.pageSize}
          facets={result.facets}
          customers={customers}
          sites={sites}
          isAdmin={admin}
          filter={filter}
        />
      </Suspense>
    </Shell>
  );
}
