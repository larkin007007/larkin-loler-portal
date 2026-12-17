import { Suspense } from 'react';
import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import {
  isSortableKey,
  queryRegister,
  REGISTER_LIMIT,
  type RegisterFilter,
  type SortDir,
} from '@/lib/register-query';
import { RegisterTable } from './RegisterTable';

/**
 * The asset register.
 *
 * Spec Ch.9, the first line of the administrator's screens: "20,000 rows,
 * virtualised. Search, saved filters, column config, bulk select, keyboard
 * navigation, CSV export. The workhorse."
 *
 * This page is now a thin shell around the query: it reads the URL, runs one
 * SQL query, and hands the rows to the table. Everything interactive is in
 * RegisterTable, because everything interactive is a client concern — but the
 * SORT and the FILTER are not, and they happen in the database (see
 * lib/register-query.ts for why).
 *
 * THE URL IS THE STATE
 * `?q=`, `?status=`, `?customerId=`, `?sort=`, `?dir=` — all read here, all
 * passed to the same query the CSV, Excel and PDF endpoints use. A filtered
 * register is therefore a link somebody can send, and the file somebody
 * downloads is provably the same rows as the screen it came from.
 *
 * STILL NOT DONE, AND SAID SO ON THE PAGE
 * The 200-row cap and no virtualisation. Ch.9 wants 20,000 rows in a
 * virtualised table; that is a larger piece of work (measured row heights, a
 * windowed renderer, keyset pagination) and pretending otherwise by quietly
 * showing the first 200 would be worse than saying so.
 */

type SearchParams = {
  q?: string;
  customerId?: string;
  siteId?: string;
  status?: string;
  category?: string;
  equipmentClass?: string;
  swlMin?: string;
  swlMax?: string;
  sort?: string;
  dir?: string;
};

function num(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
}

export default async function AppHome({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireStaff();
  const admin = isAdmin(user.role);
  const sp = await searchParams;

  const filter: RegisterFilter = {
    q: sp.q?.trim() || undefined,
    customerId: sp.customerId || undefined,
    siteId: sp.siteId || undefined,
    status: sp.status || undefined,
    category: sp.category || undefined,
    equipmentClass: sp.equipmentClass || undefined,
    swlMin: num(sp.swlMin),
    swlMax: num(sp.swlMax),
  };

  const sort = isSortableKey(sp.sort) ? sp.sort : undefined;
  const dir: SortDir = sp.dir === 'desc' ? 'desc' : 'asc';

  const { result, customers, sites } = await withTenant(tenantOf(user), async (c) => {
    const r = await queryRegister(c, { filter, sort, dir });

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
  });

  const filtered = Object.values(filter).some((v) => v !== undefined);

  return (
    <Shell nav={staffNav(user)} title="Asset register" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Asset register
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
        {filtered
          ? `${result.rows.length} asset${result.rows.length === 1 ? '' : 's'} match the filter.`
          : `${result.rows.length} asset${result.rows.length === 1 ? '' : 's'} in this organisation.`}{' '}
        Click a column heading to sort. Tick the boxes to work on several at
        once.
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
          truncated={result.truncated}
          facets={result.facets}
          customers={customers}
          sites={sites}
          isAdmin={admin}
          limit={REGISTER_LIMIT}
        />
      </Suspense>
    </Shell>
  );
}
