'use server';

import { revalidatePath } from 'next/cache';
import { createHash } from 'node:crypto';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { objectStore } from '@/lib/storage';

export type DocumentState = { error?: string; ok?: string };

/** The document types the database accepts. Ch.11: certificate | photo | manual | sds | other */
const TYPES = ['certificate', 'manual', 'sds', 'other'] as const;

/** Ch.8: a customer sees a document only when its visibility says so. */
const VISIBILITIES = ['internal', 'customer'] as const;

/** 20 MB. A manual is a few MB; anything larger is a mistake or an attack. */
const MAX_BYTES = 20 * 1024 * 1024;

/**
 * Sniff the file type from the bytes rather than trusting the name or the
 * browser's declared type. Same reasoning as the photo path: an attacker
 * controls both the filename and the Content-Type header.
 */
function sniff(bytes: Uint8Array): string | null {
  const b = bytes;
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)
    return 'application/pdf'; // %PDF
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47)
    return 'image/png';
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04)
    return 'application/zip'; // .docx/.xlsx are zips; accepted as "other"
  return null;
}

/**
 * Upload a document against an asset.
 *
 * Spec Ch.11: "Upload certificates, manuals, safety data sheets and photos;
 * drag-and-drop and bulk; per-file type, revision, expiry; visible ingest
 * status." This is the single-file path with type, revision and expiry; bulk
 * drag-and-drop is a later pass.
 *
 * Spec Ch.14 rule 1: "Bytes never go in the database." The file goes to the
 * object store and only its sha256 and byte count are recorded — exactly how a
 * certificate is written in src/lib/issue.ts, and in the same order: bytes
 * first, row second, because a transaction cannot roll back an S3 put.
 */
export async function uploadDocument(
  _prev: DocumentState,
  formData: FormData
): Promise<DocumentState> {
  const user = await requireStaff();
  if (!isAdmin(user.role)) {
    return { error: 'Only an administrator may upload documents.' };
  }

  const assetId = String(formData.get('assetId') ?? '');
  const type = String(formData.get('documentType') ?? '');
  const visibility = String(formData.get('visibility') ?? 'internal');
  const revision = String(formData.get('revision') ?? '').trim();
  const revisionDate = String(formData.get('revisionDate') ?? '').trim();
  const reviewDue = String(formData.get('reviewDueAt') ?? '').trim();
  const file = formData.get('file');

  if (!assetId || !/^[0-9a-f-]{36}$/i.test(assetId)) {
    return { error: 'Choose the asset this document belongs to.' };
  }
  if (!(TYPES as readonly string[]).includes(type)) {
    return { error: 'Choose a document type.' };
  }
  if (!(VISIBILITIES as readonly string[]).includes(visibility)) {
    return { error: 'Choose who may see this document.' };
  }
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose a file to upload.' };
  }
  if (file.size > MAX_BYTES) {
    return { error: 'That file is larger than 20 MB.' };
  }

  const iso = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null);
  const revDate = iso(revisionDate);
  const reviewAt = iso(reviewDue);
  if (revisionDate && !revDate) return { error: 'The revision date is not a valid date.' };
  if (reviewDue && !reviewAt) return { error: 'The review date is not a valid date.' };

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniff(bytes);
  if (!mime) {
    return { error: 'That file is not a PDF, JPEG, PNG or Office document.' };
  }

  // The asset must be this tenant's — RLS makes a foreign one invisible, so an
  // empty result means "not yours or not there", and the two are not
  // distinguished (Ch.13).
  const asset = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT a.id, a.customer_id, a.organisation_id, a.asset_tag
         FROM assets a
        WHERE a.id = $1 AND a.deleted_at IS NULL`,
      [assetId]
    );
    return rows[0] as
      | { id: string; customer_id: string; organisation_id: string; asset_tag: string }
      | undefined;
  });
  if (!asset) return { error: 'That asset could not be found.' };

  const sha256 = createHash('sha256').update(bytes).digest('hex');

  // Namespaced key (Ch.14 rule 5). The random suffix means uploading a
  // corrected manual creates a new object rather than overwriting the old one
  // (Ch.14 rule 6) — a manual revision is a document you may have to produce.
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80);
  const storageKey =
    `${asset.organisation_id}/${asset.customer_id}/asset-${asset.id}/` +
    `${type}-${sha256.slice(0, 12)}-${Date.now()}-${safeName}`;

  const store = objectStore();
  try {
    await store.finalise(storageKey, bytes);
  } catch {
    return { error: 'The file could not be stored. Nothing was recorded.' };
  }

  try {
    await withTenant(tenantOf(user), async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO documents (
           organisation_id, customer_id, document_type, owner_asset_id,
           storage_key, filename, mime_type, bytes, sha256,
           revision, revision_date, review_due_at, visibility, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
         RETURNING id`,
        [
          asset.organisation_id,
          asset.customer_id,
          type,
          asset.id,
          storageKey,
          file.name.slice(0, 200),
          mime,
          bytes.length,
          sha256,
          revision || null,
          revDate,
          reviewAt,
          visibility,
          user.userId,
        ]
      );

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'document.uploaded', 'document', $3, $4, 'ok')`,
        [
          asset.organisation_id,
          user.userId,
          rows[0].id,
          `${type} “${file.name}” on ${asset.asset_tag} · ${bytes.length} bytes · sha256 ${sha256.slice(0, 16)}…`,
        ]
      );
    });
  } catch (err) {
    // The row failed, so nothing references the bytes. Clean up rather than
    // leaving an orphan object.
    await store.discard(storageKey).catch(() => {});
    const e = err as { code?: string };
    if (e.code === '42501') return { error: 'Your role is not permitted to upload documents.' };
    return { error: 'The document could not be recorded. Nothing was saved.' };
  }

  revalidatePath('/app/documents');
  revalidatePath(`/app/assets/${assetId}`);
  return { ok: `“${file.name}” uploaded to ${asset.asset_tag}.` };
}
