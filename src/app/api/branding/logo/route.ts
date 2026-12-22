import { NextResponse } from 'next/server';
import { getSession, isStaff } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { readEmbeddableImage } from '@/lib/logo-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Preview of the organisation's own certificate logos, for the Branding screen.
 *
 * Staff only, and never a public URL: these are the marks that get embedded in
 * a certificate, and a public path to them would be a public path to the
 * organisation's assets. The certificate itself never fetches this — issue.ts
 * reads the bytes straight from the store.
 */
export async function GET(req: Request) {
  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const slot = new URL(req.url).searchParams.get('slot');
  if (slot !== 'certificate' && slot !== 'leea') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const row = await withTenant(
    {
      organisationId: user.organisationId,
      userId: user.userId,
      role: user.role,
      customerId: user.customerId,
    },
    async (c) => {
      const { rows } = await c.query<{
        certificate_logo_key: string | null;
        certificate_logo_mime: string | null;
        leea_logo_key: string | null;
        leea_logo_mime: string | null;
      }>(
        `SELECT certificate_logo_key, certificate_logo_mime,
                leea_logo_key, leea_logo_mime
           FROM organisations WHERE id = $1`,
        [user.organisationId]
      );
      return rows[0] ?? null;
    }
  );

  const key = slot === 'certificate' ? row?.certificate_logo_key : row?.leea_logo_key;
  const mime = slot === 'certificate' ? row?.certificate_logo_mime : row?.leea_logo_mime;

  const img = await readEmbeddableImage(key, mime);
  if (!img) {
    return NextResponse.json({ error: 'no_logo' }, { status: 404 });
  }

  const body = Buffer.from(img.bytes);
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': img.mime,
      'Content-Length': String(body.length),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
