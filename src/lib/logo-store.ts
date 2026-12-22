import 'server-only';

import { createHash } from 'node:crypto';
import { withTenant, type TenantContext } from './db';
import { objectStore, storageIsEphemeral } from './storage';

/**
 * SIGNATURES AND LOGOS — the three small images a certificate embeds.
 *
 *   1. A staff member's signature, drawn on a canvas or uploaded as an image.
 *   2. The organisation's certificate logo — the company mark, top right of the
 *      report of thorough examination.
 *   3. The LEEA membership mark, top left.
 *
 * WHY THESE ARE NOT `documents` ROWS
 *
 *   A photograph is a `documents` row because it is a thing a client may want to
 *   list, download, share or delete, and the register has a place for it.
 *   A signature is not: it is one current image per person, replaced rather
 *   than accumulated, never listed in a document register, and it must never be
 *   downloadable by a customer or reachable from the public path. A logo is the
 *   same shape. So they are three key columns on the row that owns them, and an
 *   object in the store namespaced by tenant:
 *
 *       {org}/signatures/{user}/{sha8}.png       users.signature_key
 *       {org}/logos/certificate/{sha8}.png       organisations.certificate_logo_key
 *       {org}/logos/leea/{sha8}.png              organisations.leea_logo_key
 *
 *   The hash in the name is the version, per Ch.14 rule 6: a re-taken signature
 *   is a new object rather than a silent overwrite of the old one, so a
 *   certificate already issued that embeds the previous signature is not
 *   changed by the fact that somebody re-drew theirs.
 *
 * WHY THE BYTES ARE SNIFFED RATHER THAN TRUSTED
 *
 *   The filename and the Content-Type both come from the browser. Neither is
 *   evidence. pdf-lib embeds PNG and JPEG only, and both have an unmistakable
 *   magic number, so the container is read from the bytes and anything else is
 *   refused with a sentence a person can act on.
 *
 *   GIF, SVG and WebP are refused deliberately. SVG would be the dangerous one
 *   — it is XML, it can carry script, and it would be embedded in a document
 *   that is generated on the server. It is not on the allowed list because
 *   "image/svg+xml" is not something this needs.
 */

/** 2 MB. A drawn signature is ~5 KB; a photographed one is still under this. */
export const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024;
/** 4 MB. A logo might be a large PNG with a transparent background. */
export const MAX_LOGO_BYTES = 4 * 1024 * 1024;

export type ImageMime = 'image/png' | 'image/jpeg';

/** Read the container from the bytes. Returns null for anything not allowed. */
export function sniffSignatureImage(bytes: Uint8Array): ImageMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  return null;
}

const sha8 = (bytes: Uint8Array) =>
  createHash('sha256').update(bytes).digest('hex').slice(0, 8);

export type StoreResult =
  | { ok: true; key: string; mime: ImageMime; bytes: number }
  | { ok: false; error: string };

/**
 * Save a staff member's signature and point their `users` row at it.
 *
 * Self-service and structurally so: the UPDATE names `current_actor()`, and the
 * `users_guard_signature` trigger from migration 021 refuses a signature change
 * that is not the acting user's own — for every role, administrators included.
 * A signature is the act of a named person; an administrator who could set a
 * colleague's signature could sign in their name.
 */
export async function storeUserSignature(
  ctx: TenantContext,
  file: File
): Promise<StoreResult> {
  if (file.size === 0) return { ok: false, error: 'That file is empty.' };
  if (file.size > MAX_SIGNATURE_BYTES) {
    return { ok: false, error: 'That signature image is larger than 2 MB.' };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffSignatureImage(bytes);
  if (!mime) {
    return { ok: false, error: 'A signature must be a PNG or JPEG image.' };
  }

  const ext = mime === 'image/png' ? 'png' : 'jpg';
  const key = `${ctx.organisationId}/signatures/${ctx.userId}/${sha8(bytes)}.${ext}`;

  const store = objectStore();
  try {
    await store.finalise(key, bytes);
  } catch {
    return { ok: false, error: 'The signature could not be stored. Nothing was changed.' };
  }

  try {
    await withTenant(ctx, async (c) => {
      await c.query(
        `UPDATE users
            SET signature_key = $1, signature_mime = $2, signature_at = now()
          WHERE id = current_actor()`,
        [key, mime]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'user.signature_set', 'user', $3, $4, 'ok')`,
        [ctx.organisationId, ctx.userId, ctx.userId, `${mime} · ${bytes.length} bytes`]
      );
    });
  } catch (err) {
    // The row did not move, so nothing references these bytes.
    await store.discard(key).catch(() => {});
    const e = err as { message?: string };
    if (e.message?.includes('users_self_service_only')) {
      return { ok: false, error: 'You can only change your own signature.' };
    }
    return { ok: false, error: 'The signature could not be recorded.' };
  }

  return { ok: true, key, mime, bytes: bytes.length };
}

/** Remove a staff member's signature. The bytes stay in the store, unreferenced. */
export async function clearUserSignature(ctx: TenantContext): Promise<void> {
  await withTenant(ctx, async (c) => {
    await c.query(
      `UPDATE users
          SET signature_key = NULL, signature_mime = NULL, signature_at = NULL
        WHERE id = current_actor()`
    );
    await c.query(
      `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                 entity_type, entity_id, detail, outcome)
       VALUES ($1, $2, 'user.signature_removed', 'user', $3, 'removed', 'ok')`,
      [ctx.organisationId, ctx.userId, ctx.userId]
    );
  });
}

export type LogoSlot = 'certificate' | 'leea';

/**
 * Save one of the two certificate logos and point the organisation at it.
 *
 * Administrator-only, and the database enforces it three deep: requireAdmin()
 * in the action, the `organisations_write_admin` policy, and
 * `guard_organisation_writes` which re-reads the actor's role. What a statutory
 * report looks like is an organisation's decision, not an examiner's.
 */
export async function storeCertificateLogo(
  ctx: TenantContext,
  slot: LogoSlot,
  file: File
): Promise<StoreResult> {
  if (file.size === 0) return { ok: false, error: 'That file is empty.' };
  if (file.size > MAX_LOGO_BYTES) {
    return { ok: false, error: 'That logo is larger than 4 MB.' };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffSignatureImage(bytes);
  if (!mime) {
    return { ok: false, error: 'A logo must be a PNG or JPEG image.' };
  }

  const ext = mime === 'image/png' ? 'png' : 'jpg';
  const key = `${ctx.organisationId}/logos/${slot}/${sha8(bytes)}.${ext}`;

  const store = objectStore();
  try {
    await store.finalise(key, bytes);
  } catch {
    return { ok: false, error: 'The logo could not be stored. Nothing was changed.' };
  }

  // Two column pairs, one per slot. Named in a lookup rather than interpolated
  // from a string, so the slot cannot become an injection point — it is typed
  // to two literals and this is the only place either appears.
  const keyCol = slot === 'certificate' ? 'certificate_logo_key' : 'leea_logo_key';
  const mimeCol = slot === 'certificate' ? 'certificate_logo_mime' : 'leea_logo_mime';

  try {
    await withTenant(ctx, async (c) => {
      await c.query(
        `UPDATE organisations SET ${keyCol} = $1, ${mimeCol} = $2 WHERE id = $3`,
        [key, mime, ctx.organisationId]
      );
    });
  } catch (err) {
    await store.discard(key).catch(() => {});
    const e = err as { message?: string };
    if (e.message?.includes('organisations_admin_only')) {
      return { ok: false, error: 'Only an administrator may change the certificate logos.' };
    }
    return { ok: false, error: 'The logo could not be recorded.' };
  }

  return { ok: true, key, mime, bytes: bytes.length };
}

/** Remove a logo. The certificate falls back to the drawn mark. */
export async function clearCertificateLogo(
  ctx: TenantContext,
  slot: LogoSlot
): Promise<void> {
  const keyCol = slot === 'certificate' ? 'certificate_logo_key' : 'leea_logo_key';
  const mimeCol = slot === 'certificate' ? 'certificate_logo_mime' : 'leea_logo_mime';

  await withTenant(ctx, async (c) => {
    await c.query(
      `UPDATE organisations SET ${keyCol} = NULL, ${mimeCol} = NULL WHERE id = $1`,
      [ctx.organisationId]
    );
  });
}

/**
 * Read one image back for embedding in a certificate.
 *
 * Returns null on ANY failure — a missing object, a store that is not
 * configured, a key that no longer resolves. The certificate then prints the
 * drawn fallback mark. A statutory report must not fail to issue because an
 * image is absent; that trade is the whole reason the fallback exists.
 */
export async function readEmbeddableImage(
  key: string | null | undefined,
  mime: string | null | undefined
): Promise<{ bytes: Uint8Array; mime: ImageMime } | null> {
  if (!key || !mime) return null;
  if (mime !== 'image/png' && mime !== 'image/jpeg') return null;

  try {
    const bytes = await objectStore().read(key);
    if (bytes.length === 0) return null;
    // Sniff again: the row is the claim, the bytes are the evidence.
    const actual = sniffSignatureImage(bytes);
    if (!actual) return null;
    return { bytes, mime: actual };
  } catch {
    return null;
  }
}

/** True when images will survive; used to warn about the local driver. */
export function logoStorageIsDurable(): boolean {
  return !storageIsEphemeral();
}
