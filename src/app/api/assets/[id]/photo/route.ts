import { NextResponse } from 'next/server';
import { getSession, isStaff } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { objectStore } from '@/lib/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * /api/assets/{id}/photo — the thumbnail of an asset's most recent photograph.
 *
 * This is the picture the register, the asset page and the label sheet draw. It
 * is behind a session, exactly like /api/documents/[id]:
 *
 *   * Fetched through RLS, so a cross-tenant id is a 404 rather than a 403 —
 *     a 403 would confirm the id exists (Ch.13).
 *   * A customer user does not reach it at all. Ch.8: the public page is the
 *     only thing a customer gets, and that is by token alone. The asset photo
 *     is staff-facing.
 *   * Returns the thumbnail when there is one and the original when there is
 *     not. A photograph taken before thumbnails existed is not broken; it is
 *     just bigger. That is the whole reason `thumbnail_key` is nullable.
 *
 * The asset may have no photograph. That is normal — most assets in a register
 * are added in the office — so 404 here is a routine answer, not an error, and
 * the caller draws a placeholder.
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
  if (!isStaff(user.role)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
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
      mime_type: string;
      thumbnail_key: string | null;
    }>(
      `SELECT storage_key, mime_type, thumbnail_key
         FROM documents
        WHERE owner_asset_id = $1
          AND document_type = 'photo'
          AND deleted_at IS NULL
        ORDER BY ingested_at DESC
        LIMIT 1`,
      [id]
    );
    return rows[0] ?? null;
  });

  if (!doc) {
    return new NextResponse(null, { status: 404 });
  }

  const useThumb = Boolean(doc.thumbnail_key);
  let bytes: Uint8Array;
  try {
    bytes = await objectStore().read(useThumb ? (doc.thumbnail_key as string) : doc.storage_key);
  } catch {
    // The thumbnail can be missing while the original is present (a failed
    // thumbnail write is deliberately non-fatal). Try the original before
    // giving up, so a recoverable case does not lose the picture.
    if (!useThumb) {
      return NextResponse.json({ error: 'object_missing' }, { status: 410 });
    }
    try {
      bytes = await objectStore().read(doc.storage_key);
    } catch {
      return NextResponse.json({ error: 'object_missing' }, { status: 410 });
    }
    return new NextResponse(Buffer.from(bytes), {
      status: 200,
      headers: {
        'Content-Type': doc.mime_type,
        'Content-Length': String(bytes.length),
        'Content-Disposition': 'inline',
        'Cache-Control': 'private, max-age=60',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  const body = Buffer.from(bytes);
  return new NextResponse(body, {
    status: 200,
    headers: {
      'Content-Type': useThumb ? 'image/jpeg' : doc.mime_type,
      'Content-Length': String(body.length),
      'Content-Disposition': 'inline',
      // sixty seconds: long enough that drawing the same thumbnail in a grid
      // and then on the asset page does not fetch it twice, short enough that a
      // replaced photograph appears at once.
      'Cache-Control': 'private, max-age=60',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
