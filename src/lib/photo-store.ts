import 'server-only';

import { createHash } from 'node:crypto';
import { withTenant, type TenantContext } from './db';
import { objectStore } from './storage';

/**
 * Store a photograph against a piece of equipment.
 *
 * Spec Ch.14: "Uncontrolled, this is your only serious storage problem: 210 GB
 * a year versus 18 GB. Handle it in the browser, before upload." The downscale
 * therefore happens in the examiners's browser (src/lib/offline/photo.client.ts,
 * 2000px longest edge, JPEG 0.82) and what arrives here is already ~300 KB. This
 * function re-checks the bytes anyway rather than trusting the client, because a
 * client that skipped the pipeline would otherwise fill the bucket.
 *
 * Spec Ch.14 rule 1: "Bytes never go in the database." Bytes to the object
 * store first, row second — the same order as src/lib/issue.ts, because a
 * transaction cannot roll back an S3 put.
 *
 * Spec Ch.14 rule 5: the key is namespaced by tenant and customer, and rule 6
 * ("version, never overwrite") is honoured by the millisecond suffix: a second
 * photo of the same sling is a second object, not a replacement of the first.
 */

/** 8 MB. A phone JPEG after the browser pipeline is ~300 KB; this is a ceiling. */
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export type PhotoAsset = {
  id: string;
  customer_id: string;
  organisation_id: string;
  asset_tag: string;
};

export type PhotoResult = { ok: true; documentId: string } | { error: string };

/**
 * Sniff the container from the bytes. An attacker controls both the filename
 * and the Content-Type header, so neither is evidence of anything.
 */
function sniffImage(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg';
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png';
  if (
    bytes.length >= 12 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  )
    return 'image/webp';
  return null;
}

export async function storeAssetPhoto(
  ctx: { userId: string; organisationId: string },
  tenant: TenantContext,
  asset: PhotoAsset,
  file: File
): Promise<PhotoResult> {
  if (file.size === 0) return { error: 'That photograph is empty.' };
  if (file.size > MAX_PHOTO_BYTES) {
    return { error: 'That photograph is larger than 8 MB even after resizing.' };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return { error: 'That file is not a JPEG, PNG or WebP image.' };

  const sha256 = createHash('sha256').update(bytes).digest('hex');

  const safeName =
    (file.name || 'photo.jpg').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-80) || 'photo.jpg';
  const storageKey =
    `${asset.organisation_id}/${asset.customer_id}/asset-${asset.id}/` +
    `photo-${sha256.slice(0, 12)}-${Date.now()}-${safeName}`;

  const store = objectStore();
  try {
    await store.finalise(storageKey, bytes);
  } catch {
    return { error: 'The photograph could not be stored. Nothing was recorded.' };
  }

  try {
    const documentId = await withTenant(tenant, async (c) => {
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO documents (
           organisation_id, customer_id, document_type, owner_asset_id,
           storage_key, filename, mime_type, bytes, sha256,
           visibility, uploaded_by)
         VALUES ($1, $2, 'photo', $3, $4, $5, $6, $7, $8, 'internal', $9)
         RETURNING id`,
        [
          asset.organisation_id,
          asset.customer_id,
          asset.id,
          storageKey,
          file.name.slice(0, 200) || 'photo.jpg',
          mime,
          bytes.length,
          sha256,
          ctx.userId,
        ]
      );

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'photo.uploaded', 'asset', $3, $4, 'ok')`,
        [
          asset.organisation_id,
          ctx.userId,
          asset.id,
          `photograph on ${asset.asset_tag} · ${bytes.length} bytes · sha256 ${sha256.slice(0, 16)}…`,
        ]
      );

      return rows[0].id;
    });

    return { ok: true, documentId };
  } catch (err) {
    // The row failed, so nothing references the bytes. Clean up rather than
    // leaving an orphan object in the bucket.
    await store.discard(storageKey).catch(() => {});
    const e = err as { code?: string };
    if (e.code === '42501') {
      return { error: 'Your role is not permitted to add photographs.' };
    }
    return { error: 'The photograph could not be recorded. Nothing was saved.' };
  }
}
