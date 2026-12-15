import { NextResponse } from 'next/server';
import { createHash } from 'node:crypto';
import path from 'node:path';

import { getSession, tenantOf, isStaff } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { objectStore } from '@/lib/storage';

/**
 * Photo upload — resumable, idempotent, chunked.
 *
 * Spec Ch.16, on the three things that go wrong here:
 *
 *   Resume      "Multipart upload with resumption, so a partial 8 MB upload
 *                does not restart from zero."
 *   Idempotency "a retried upload must never create a duplicate examination"
 *               — and the same is true of the photo itself.
 *   Order       "Sync the examination record first, then photos against its ID."
 *
 * The protocol is deliberately dumb, because a phone in a plant room has an
 * unreliable connection and no way to debug:
 *
 *   1. POST with `?probe=1` returns how many bytes the server already holds for
 *      this clientPhotoId. The client sends the rest from that offset.
 *   2. POST with a chunk appends it. The server rejects any chunk that does not
 *      start at exactly the byte the file currently ends on, so a reordered or
 *      duplicated chunk cannot corrupt the file.
 *   3. When the received byte count equals the declared total, the server
 *      computes SHA-256, writes the `documents` row, and marks the session
 *      complete. A retry after that returns `already_complete` and writes
 *      nothing.
 *
 * Ch.14 rule 1: "Bytes never in the database. The bucket holds objects;
 * Postgres holds metadata." So the bytes go to a directory and the row records
 * size, checksum, type and owner.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Ch.14 rule 5: "Size ceiling, MIME allow-list verified by content sniffing." */
const MAX_BYTES = 12 * 1024 * 1024;
const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** Sniff the magic bytes rather than trusting the declared type. */
function sniffMime(buf: Uint8Array): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47
  ) {
    return 'image/png';
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return 'image/webp';
  }
  return null;
}

export async function POST(req: Request) {
  const user = await getSession();
  if (!user || !isStaff(user.role)) {
    return NextResponse.json({ ok: false, error: 'unauthenticated' }, { status: 401 });
  }

  const url = new URL(req.url);
  const clientPhotoId = url.searchParams.get('clientPhotoId') ?? '';
  const clientUuid = url.searchParams.get('clientUuid') ?? '';
  const probe = url.searchParams.get('probe') === '1';

  // The id is client-generated; it lands in a filesystem path, so constrain it.
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(clientPhotoId)) {
    return NextResponse.json({ ok: false, error: 'bad clientPhotoId' }, { status: 400 });
  }
  if (!/^[a-zA-Z0-9-]{8,64}$/.test(clientUuid)) {
    return NextResponse.json({ ok: false, error: 'bad clientUuid' }, { status: 400 });
  }

  // The parent examination must exist before its photos. Ch.16 "Order".
  const parent = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{ id: string; customer_id: string }>(
      `SELECT id, customer_id FROM inspections
        WHERE organisation_id = $1 AND client_uuid = $2`,
      [user.organisationId, clientUuid]
    );
    return rows[0] ?? null;
  });

  if (!parent) {
    return NextResponse.json(
      { ok: false, error: 'parent_not_synced', retryAfter: true },
      { status: 409 }
    );
  }

  // Ch.14 rule 4: namespaced keys — org/{org}/cust/{customer}/...
  // The key is the object's identity in whichever store is configured.
  const storageKey = path.posix.join(
    user.organisationId,
    parent.customer_id,
    `${clientPhotoId}.bin`
  );
  const store = objectStore();

  // --- probe: how much do we already have? -------------------------------
  if (probe) {
    return NextResponse.json({ ok: true, have: await store.sizeOf(storageKey) });
  }

  // --- already complete? idempotent no-op ---------------------------------
  const existing = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{ id: string }>(
      `SELECT id FROM upload_sessions
        WHERE organisation_id = $1 AND client_photo_id = $2 AND completed_at IS NOT NULL`,
      [user.organisationId, clientPhotoId]
    );
    return rows[0] ?? null;
  });
  if (existing) {
    return NextResponse.json({ ok: true, already_complete: true, documentId: existing.id });
  }

  // --- append a chunk -----------------------------------------------------
  const declaredBytes = Number(url.searchParams.get('declaredBytes') ?? '0');
  const offset = Number(url.searchParams.get('offset') ?? '0');
  if (declaredBytes <= 0 || declaredBytes > MAX_BYTES) {
    return NextResponse.json({ ok: false, error: 'bad declaredBytes' }, { status: 400 });
  }

  const chunk = new Uint8Array(await req.arrayBuffer());

  // The store is the authority on how much it holds. A chunk that does not
  // start where the object ends is a retransmit or a reorder; either way the
  // client is told where to resume rather than the object being corrupted.
  let have: number;
  const before = await store.sizeOf(storageKey);
  if (chunk.length === 0 && before === declaredBytes) {
    // A recovery call: the object is already complete, there is nothing to
    // append, we only need the document row written. This is what a retry
    // after a failed commit looks like.
    have = before;
  } else {
    const appended = await store.append(storageKey, chunk, offset);
    have = appended.have;

    if (have < offset + chunk.length) {
      // The store refused: it holds a different number of bytes than the client
      // thought. Say so and let it resume.
      return NextResponse.json({ ok: true, have, resend_from: have });
    }
  }
  if (have > declaredBytes) {
    return NextResponse.json({ ok: false, error: 'chunk exceeds declared size' }, { status: 400 });
  }

  if (have === declaredBytes) {
    // --- finalise ---------------------------------------------------------
    const buf = await store.read(storageKey);
    const sniffed = sniffMime(buf);
    if (!sniffed || !ALLOWED_MIME.has(sniffed)) {
      await store.discard(storageKey);
      return NextResponse.json({ ok: false, error: 'not_an_allowed_image' }, { status: 415 });
    }

    const sha256 = createHash('sha256').update(buf).digest('hex');
    await store.finalise(storageKey, buf);

    // NOTE ON ATOMICITY. The object is written before the transaction commits,
    // and the two cannot be made atomic. The order is chosen so that a crash
    // leaves an orphan object (harmless, cleaned up by retention) rather than a
    // document row pointing at bytes that do not exist (a broken record). The
    // retry path above makes the orphan recoverable.
    const documentId = await withTenant(tenantOf(user), async (c) => {
      // A photo already recorded under this client id is the same photo.
      const dup = await c.query<{ id: string }>(
        `SELECT d.id
           FROM documents d
           JOIN upload_sessions u ON u.storage_key = d.storage_key
          WHERE u.organisation_id = $1 AND u.client_photo_id = $2
          LIMIT 1`,
        [user.organisationId, clientPhotoId]
      );
      if (dup.rows.length > 0) return dup.rows[0].id;

      // Ch.14 rule 6: version, never overwrite. The client id makes the name
      // unique, so a re-taken photo is a new object rather than a silent
      // replacement of the old one.
      const doc = await c.query<{ id: string }>(
        `INSERT INTO documents
            (organisation_id, customer_id, document_type, owner_inspection_id,
             storage_key, filename, mime_type, bytes, sha256, visibility, uploaded_by)
         VALUES ($1, $2, 'photo', $3, $4, $5, $6, $7, $8, 'customer', $9)
         RETURNING id`,
        [
          user.organisationId,
          parent.customer_id,
          parent.id,
          storageKey,
          `${clientPhotoId}.jpg`,
          sniffed,
          buf.length,
          sha256,
          user.userId,
        ]
      );

      await c.query(
        `INSERT INTO upload_sessions
            (organisation_id, client_photo_id, inspection_id, storage_key,
             bytes_received, declared_bytes, sha256, mime_type, filename, completed_at)
         VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8, now())
         ON CONFLICT (organisation_id, client_photo_id)
         DO UPDATE SET bytes_received = EXCLUDED.bytes_received,
                       declared_bytes = EXCLUDED.declared_bytes,
                       sha256 = EXCLUDED.sha256,
                       mime_type = EXCLUDED.mime_type,
                       completed_at = now(),
                       updated_at = now()`,
        [
          user.organisationId,
          clientPhotoId,
          parent.id,
          storageKey,
          buf.length,
          sha256,
          sniffed,
          `${clientPhotoId}.jpg`,
        ]
      );

      // The audit/sync row is written LAST and is not allowed to fail the
      // transaction. It did once — a missing sequence grant raised 42501 and
      // rolled back the document row that had just been inserted, leaving the
      // photo on disk with no record of it. A trail you cannot write must not
      // destroy the record it was describing.
      try {
        await c.query(
          `INSERT INTO sync_events (organisation_id, user_id, client_uuid, kind, outcome, detail)
           VALUES ($1, $2, $3, 'photo', 'ok', $4)`,
          [user.organisationId, user.userId, clientPhotoId, `${buf.length} bytes, ${sniffed}, sha256 ${sha256.slice(0, 12)}`]
        );
      } catch (e) {
        // Best effort. The document row stands; the missing log line is
        // reported to stderr for the operator, not to the examiner.
        console.error('sync_events write failed', e);
      }

      return doc.rows[0].id;
    });

    return NextResponse.json({ ok: true, complete: true, documentId, bytes: have });
  }

  return NextResponse.json({ ok: true, have, complete: false });
}
