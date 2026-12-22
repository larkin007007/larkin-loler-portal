import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { readEmbeddableImage } from '@/lib/logo-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * The signed-in user's OWN signature, for the preview on /account/signature.
 *
 * Only ever the caller's own — the row is selected by `current_actor()`, and
 * there is no id parameter to tamper with. That is not a permission check I
 * could forget to write: there is nothing to pass.
 *
 * Served inline rather than as an attachment, because it is shown in an <img>,
 * with nosniff and no-store. A signature is not a document a client downloads.
 */
export async function GET() {
  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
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
        signature_key: string | null;
        signature_mime: string | null;
      }>(`SELECT signature_key, signature_mime FROM users WHERE id = current_actor()`);
      return rows[0] ?? null;
    }
  );

  const img = await readEmbeddableImage(row?.signature_key, row?.signature_mime);
  if (!img) {
    return NextResponse.json({ error: 'no_signature' }, { status: 404 });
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
