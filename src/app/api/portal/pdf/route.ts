import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { getBrand } from '@/lib/brand';
import type { ColumnKey } from '@/lib/register-columns';
import { portalColumnFilterAllowed, PORTAL_ALL } from '@/lib/portal-columns';
import { queryPortalAssets, portalColumnsFrom } from '@/lib/portal-query';
import { COLUMN_BY_KEY } from '@/lib/register-columns';
import type { SortDir } from '@/lib/register-query';
import { renderRegisterPdf } from '@/lib/register-pdf';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/portal/pdf?cols=...&sort=...&q=...
 *
 * The customer's equipment list on paper.
 *
 * Why a customer would print: they are showing it to somebody, or it goes in a
 * file. It is the same argument as the register sheet (Ch.11: this industry is
 * paper-based), applied to the other audience — and the header says whose list
 * it is, because a customer's printout sits next to a supplier's.
 *
 * NO `ids` PARAMETER. The register can print "the ones I ticked". A customer
 * does not tick forty boxes to print their own equipment; they print the whole
 * list or the filtered list. Adding selection here would be copying a feature
 * because it exists rather than because the audience wants it (Ch.3 principle
 * 5's whole argument).
 */
export async function GET(req: Request): Promise<Response> {
  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }
  if (isStaff(user.role)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const p = new URL(req.url).searchParams;

  const keys = portalColumnsFrom(p.get('cols')) as ColumnKey[];
  const columns = keys.map((k) => COLUMN_BY_KEY[k]);

  const sortRaw = p.get('sort') ?? undefined;
  const sort =
    sortRaw && portalColumnFilterAllowed(sortRaw as ColumnKey)
      ? (sortRaw as ColumnKey)
      : undefined;
  const dir: SortDir = p.get('dir') === 'desc' ? 'desc' : 'asc';

  const { rows, truncated } = await withTenant(tenantOf(user), (c) =>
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

  const brand = await getBrand(user);

  const parts: string[] = [];
  if (p.get('status')) parts.push(`status: ${String(p.get('status')).replace(/_/g, ' ')}`);
  if (p.get('q')) parts.push(`matching "${String(p.get('q')).slice(0, 40)}"`);
  if (truncated) parts.push('first 200 rows');

  const bytes = await renderRegisterPdf({
    columns,
    rows,
    organisationName: brand.organisationName ?? 'LOLER Portal',
    filterSummary: parts.length > 0 ? parts.join(' · ') : null,
    title: 'Your equipment',
  });

  const stamp = new Date().toISOString().slice(0, 10);

  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `inline; filename="your-equipment-${stamp}.pdf"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
