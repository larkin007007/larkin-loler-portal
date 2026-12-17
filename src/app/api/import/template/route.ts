import { NextResponse } from 'next/server';
import { getSession, isStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { toXlsxMulti } from '@/lib/xlsx';
import {
  ASSET_HEADINGS,
  CUSTOMER_HEADINGS,
} from '@/lib/import-parse';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * GET /api/import/template?kind=assets|customers
 *
 * The template a person fills in, so the headings line up with what the import
 * reads. "Download the template" is the first thing anybody does, and a
 * template that disagrees with the parser is worse than none.
 *
 * THE HEADINGS COME FROM ONE PLACE. ASSET_HEADINGS / CUSTOMER_HEADINGS in
 * import-parse.ts are both the accepted aliases and the text written here, so
 * the template cannot fall out of step with the reader.
 *
 * THE ASSETS TEMPLATE IS SEEDED WITH THE REAL CUSTOMERS, in a second sheet that
 * the import does not read. A blank sheet makes you go and find the exact
 * spelling of a customer name; a list of them in the file does not. The second
 * sheet is why this is an .xlsx and not a .csv.
 */
export async function GET(req: Request) {
  const user = await getSession();
  if (!user || !isStaff(user.role)) {
    return NextResponse.json({ error: 'Not signed in.' }, { status: 401 });
  }

  const kind = new URL(req.url).searchParams.get('kind') === 'customers' ? 'customers' : 'assets';

  if (kind === 'customers') {
    const headers = CUSTOMER_HEADINGS.map((h) => h.label);
    const rows: (string | number | null)[][] = [
      ['Example Hire Ltd', 'Example Hire', 'EX-001'],
      ['Another Customer', '', ''],
    ];
    const buf = toXlsxMulti([{ name: 'Customers', headers, rows }]);
    return fileResponse(buf, 'customers-import-template.xlsx');
  }

  // Assets. One example row so the shape is obvious, and the customers list in
  // a second sheet.
  const customers = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{ name: string; account_ref: string | null }>(
      `SELECT name, account_ref FROM customers ORDER BY name COLLATE "C"`
    );
    return rows;
  });

  const headers = ASSET_HEADINGS.map((h) => h.label);
  const example = [
    customers[0]?.name ?? 'Example Customer',
    'FLT-001',
    'Forklift truck, 2.5t',
    '',
    'SN-12345',
    'lifting equipment',
    'FLT',
    2500,
    '17/06/2026',
    '17/06/2027',
  ];

  // A second worksheet listing the customers this register already has, so the
  // person can copy a name exactly rather than guess the spelling. The import
  // reads the first sheet only.
  const buf = toXlsxMulti([
    { name: 'Assets', headers, rows: [example] },
    {
      name: 'Existing customers',
      headers: ['Customer', 'Account ref'],
      rows: customers.map((c) => [c.name, c.account_ref ?? '']),
    },
  ]);
  return fileResponse(buf, 'assets-import-template.xlsx');
}

function fileResponse(buf: Buffer, filename: string): NextResponse {
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type':
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-store',
    },
  });
}
