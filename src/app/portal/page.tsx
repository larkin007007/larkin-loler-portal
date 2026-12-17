import { Suspense } from 'react';
import { Shell } from '@/components/Shell';
import { requireUser, tenantOf, isStaff } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { withTenant } from '@/lib/db';
import type { SortDir } from '@/lib/register-query';
import { portalColumnFilterAllowed } from '@/lib/portal-columns';
import { queryPortalAssets } from '@/lib/portal-query';
import { parsePage, clampPageSize } from '@/lib/register-query';
import type { ColumnKey } from '@/lib/register-columns';
import { PortalTable } from './PortalTable';

/**
 * The customer's equipment list.
 *
 * Spec Ch.2: "/portal — customer shell. Sparse, generous, read-mostly. Maximum
 * five destinations. Assume the user is on a phone, with poor signal, and has
 * forgotten their password."
 *
 * and Ch.4: "Two or three screens maximum. No dashboards, no charts, no
 * onboarding tour. One obvious download action." — the one question being "is my
 * kit in test and where is the certificate?"
 *
 * CHANGED 17 Dec 2026, at Larkin's request: "the customer admin page your
 * equipment apply same filters and printing etc as asset register". So this page
 * now has the register's sorting, filtering, column choice and CSV / Excel / PDF
 * — but on the customer's own column set, which Ch.3 principle 5 fixes at "four
 * things per row", not the register's twelve. It pages too, for the same reason
 * the register does.
 *
 * WHAT IS NOT HERE, ON PURPOSE
 *   no bulk actions       — a customer does not move or queue equipment
 *   no checkboxes         — nothing to select for, so no "select all" either
 *   no internal vocabulary — no category, class or SWL
 *   no customer filter    — a customer has one customer, and RLS pins it
 *   no photo column       — one request per row on a phone with poor signal
 */
type SearchParams = {
  q?: string;
  siteId?: string;
  status?: string;
  sort?: string;
  dir?: string;
  page?: string;
  pageSize?: string;
};

export default async function PortalHome({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requireUser();
  if (isStaff(user.role)) redirect('/app');

  const sp = await searchParams;

  const sortRaw = sp.sort;
  const sort =
    sortRaw && portalColumnFilterAllowed(sortRaw as ColumnKey)
      ? (sortRaw as ColumnKey)
      : undefined;
  const dir: SortDir = sp.dir === 'desc' ? 'desc' : 'asc';

  const page = parsePage(sp.page);
  const pageSize = clampPageSize(sp.pageSize);

  const { result, sites } = await withTenant(tenantOf(user), async (c) => {
    const r = await queryPortalAssets(c, {
      filter: {
        q: sp.q?.trim() || undefined,
        siteId: sp.siteId || undefined,
        status: sp.status || undefined,
      },
      sort,
      dir,
      page,
      pageSize,
    });

    // Only the sites this customer has. RLS already scopes `sites` to the
    // customer, so no customer_id clause is needed — and adding one would be a
    // clause that could be wrong.
    const s = await c.query<{ id: string; name: string }>(
      `SELECT id, name FROM sites ORDER BY name COLLATE "C"`
    );

    return { result: r, sites: s.rows };
  });

  const filtered = Boolean(sp.q || sp.siteId || sp.status);

  // Counted over the whole filtered set, not the page: "3 overdue" is a fact
  // about the list, and it would be a strange fact if it changed as you paged.
  const firstOnPage =
    result.total === 0 ? 0 : (result.page - 1) * result.pageSize + 1;
  const lastOnPage = Math.min(result.page * result.pageSize, result.total);

  const nav = [
    { href: '/portal', label: 'Your equipment' },
    { href: '/portal/certificates', label: 'Certificates' },
  ];

  return (
    <Shell nav={nav} title="Your equipment" scope="customer">
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Your equipment
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 16 }}>
        {result.total === 0
          ? filtered
            ? 'Nothing matches that search.'
            : 'No equipment is recorded against this account yet.'
          : `${result.total.toLocaleString('en-GB')} item${
              result.total === 1 ? '' : 's'
            }${filtered ? ' match' : ''} — showing ${
              firstOnPage === lastOnPage
                ? firstOnPage.toLocaleString('en-GB')
                : `${firstOnPage.toLocaleString('en-GB')}–${lastOnPage.toLocaleString('en-GB')}`
            }`}
      </p>

      <Suspense
        fallback={
          <div className="card" style={{ padding: 40, textAlign: 'center' }}>
            <p className="muted" style={{ margin: 0 }}>
              Loading your equipment…
            </p>
          </div>
        }
      >
        <PortalTable
          rows={result.rows}
          total={result.total}
          page={result.page}
          pageCount={result.pageCount}
          pageSize={result.pageSize}
          statuses={result.facets.statuses}
          sites={sites}
        />
      </Suspense>
    </Shell>
  );
}
