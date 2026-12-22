import { NextResponse } from 'next/server';
import { getSession, isStaff } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { objectStore } from '@/lib/storage';
import { createHash } from 'node:crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Certificate download.
 *
 * Spec Ch.8 is explicit that the certificate PDF is never on the public page.
 * It is here, behind a session, and the row is fetched through RLS so a
 * customer user can only ever reach their own organisation's documents and a
 * cross-tenant id returns 404 rather than 403 — a 403 would confirm the id
 * exists (Ch.13).
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  /**
   * `?inline=1` opens the PDF in the browser's own viewer instead of
   * downloading it — that is the "view" link, and the browser's viewer is the
   * "print" button too (printing a PDF from the browser prints the file the
   * portal serves, not a re-render).
   *
   * The default stays `attachment`. A certificate is a statutory record: the
   * download is the behaviour that has always existed and is what the register
   * and the inspections list link to, so the inline form is opt-in and nothing
   * that already depends on this endpoint changes.
   */
  const inline = new URL(req.url).searchParams.get('inline') === '1';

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
    // Staff may read a certificate whose visibility is 'internal'; a customer
    // user may only read one marked shareable, and RLS scopes the rest.
    const { rows } = await c.query<{
      storage_key: string;
      filename: string;
      sha256: string;
      visibility: string;
      document_type: string;
    }>(
      `SELECT storage_key, filename, sha256, visibility, document_type
         FROM documents
        WHERE id = $1 AND deleted_at IS NULL`,
      [id]
    );
    return rows[0] ?? null;
  });

  if (!doc) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  if (!isStaff(user.role) && doc.visibility === 'internal') {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  let bytes: Uint8Array;
  try {
    bytes = await objectStore().read(doc.storage_key);
  } catch {
    // A row whose bytes are gone is a broken record. Say so plainly rather
    // than serving an empty file that looks like a valid certificate.
    return NextResponse.json({ error: 'object_missing' }, { status: 410 });
  }

  // Re-check the checksum on every read. If storage has been corrupted or the
  // object swapped, that is a statutory-record problem and must not pass
  // silently.
  const actual = createHash('sha256').update(bytes).digest('hex');
  if (actual !== doc.sha256) {
    return NextResponse.json({ error: 'checksum_mismatch' }, { status: 500 });
  }

  const body = Buffer.from(bytes);
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Length': String(body.length),
      'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${doc.filename.replace(/[^a-zA-Z0-9._-]/g, '_')}"`,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
