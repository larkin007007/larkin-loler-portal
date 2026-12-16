import { NextResponse } from 'next/server';
import { getSession, isStaff } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { objectStore } from '@/lib/storage';
import { createHash } from 'node:crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Document download — manuals, safety data sheets, photos, certificates.
 *
 * The certificate route (/api/certificates/[id]) came first and is unchanged;
 * this is the general one, and it applies the same four rules:
 *
 *   1. Behind a session. Spec Ch.8: nothing here is ever on the public page.
 *   2. Fetched through RLS, so a cross-tenant id returns 404 rather than 403 —
 *      a 403 would confirm the id exists (Ch.13).
 *   3. A customer user may hold only a document marked `customer` visibility.
 *      Ch.8: "Download certificates and documents" is their whole right; an
 *      internal note is not a document they have.
 *   4. The checksum is re-verified on every read and the file is served with
 *      `nosniff`. The bytes are what make a record a record.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  const user = await getSession();
  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }

  if (!/^[0-9a-f-]{36}$/i.test(id)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const tenant = {
    organisationId: user.organisationId,
    userId: user.userId,
    role: user.role,
    customerId: user.customerId,
  };

  const doc = await withTenant(tenant, async (c) => {
    const { rows } = await c.query<{
      storage_key: string;
      filename: string;
      mime_type: string;
      sha256: string;
      visibility: string;
    }>(
      `SELECT storage_key, filename, mime_type, sha256, visibility
         FROM documents
        WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    return rows[0] ?? null;
  });

  if (!doc) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  // A customer user's right reaches only what has been shared with them. 404,
  // not 403: a 403 would say "this exists, you may not have it".
  if (!isStaff(user.role) && doc.visibility === 'internal') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  let bytes: Uint8Array;
  try {
    bytes = await objectStore().read(doc.storage_key);
  } catch {
    return NextResponse.json({ error: 'object_missing' }, { status: 410 });
  }

  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== doc.sha256) {
    return NextResponse.json({ error: 'checksum_mismatch' }, { status: 500 });
  }

  const body = Buffer.from(bytes);
  return new NextResponse(body, {
    status: 200,
    headers: {
      // The stored type, sniffed from the bytes on upload — not the header the
      // browser sent. With nosniff, a browser will not second-guess it.
      'Content-Type': doc.mime_type,
      'Content-Length': String(body.length),
      'Content-Disposition': `attachment; filename="${doc.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
