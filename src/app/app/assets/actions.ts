'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { randomBytes } from 'node:crypto';
import { requireAdmin, requireStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { storeAssetPhoto, type PhotoAsset } from '@/lib/photo-store';

export type AssetState = { error?: string; ok?: string };

/**
 * A photograph against a piece of equipment.
 *
 * Spec Ch.11 gives an examiner "upload photos" as a right, and migration 014
 * lets an examiner add an asset — so the person recording the kit is the same
 * person who should photograph it. There is no admin gate here for that reason:
 * the database policy on `documents` is the control (Ch.13), and this only
 * turns a refusal into a readable sentence.
 *
 * The browser has already downscaled the image (photo.client.ts). This action
 * re-verifies the bytes rather than trusting that, and stores them under the
 * asset's namespace.
 */
export async function uploadAssetPhoto(
  _prev: AssetState,
  formData: FormData
): Promise<AssetState> {
  const user = await requireStaff();

  const assetId = String(formData.get('assetId') ?? '');
  const file = formData.get('photo');

  if (!assetId || !/^[0-9a-f-]{36}$/i.test(assetId)) {
    return { error: 'Missing asset.' };
  }
  if (!(file instanceof File) || file.size === 0) {
    return { error: 'Choose or take a photograph first.' };
  }

  // The asset must be this tenant's. RLS makes a foreign one invisible, so an
  // empty result means "not yours or not there" and the two are not
  // distinguished (Ch.13).
  const asset = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT id, customer_id, organisation_id, asset_tag
         FROM assets WHERE id = $1 AND deleted_at IS NULL`,
      [assetId]
    );
    return rows[0] as PhotoAsset | undefined;
  });
  if (!asset) return { error: 'That asset could not be found.' };

  const result = await storeAssetPhoto(
    { userId: user.userId, organisationId: user.organisationId },
    tenantOf(user),
    asset,
    file,
    formData.get('photoThumb') instanceof File
      ? (formData.get('photoThumb') as File)
      : null
  );
  if ('error' in result) return { error: result.error };

  revalidatePath(`/app/assets/${assetId}`);
  revalidatePath('/app/documents');
  // The thumbnail column on the register and the label sheet both read
  // has_photo, so adding a photograph changes two other screens.
  revalidatePath('/app');
  revalidatePath('/app/labels');
  return { ok: `Photograph added to ${asset.asset_tag}.` };
}

/**
 * A public token: 22 hex characters, from 11 random bytes.
 *
 * Spec Ch.11: the token is "random, opaque, rotatable, UNIQUE" and the public
 * page must never be enumerable. 11 bytes is 88 bits of entropy, which is
 * ample against guessing and short enough to survive being printed as a QR
 * code at 20mm. The seed already uses this shape, so the whole register stays
 * one format.
 */
function newPublicToken(): string {
  return randomBytes(11).toString('hex');
}

/**
 * Add an asset to the register.
 *
 * The token is minted here, at the moment the asset is created, and it is
 * never chosen by the user. That ordering is deliberate: the link exists from
 * the first second of the asset's life, so a label can be printed or an NFC tag
 * programmed the moment the equipment is recorded, rather than the register
 * holding assets that cannot be labelled yet.
 *
 * Spec Ch.11: "never a file path, never a sequential ID". This is neither.
 *
 * Note the two-step insert. `public_token` is NOT NULL and UNIQUE with no
 * default, and a collision is possible in principle. Rather than trust the
 * random draw, a duplicate key (23505) simply mints a fresh token and tries
 * again — bounded, so a broken random source cannot spin forever.
 */
export async function createAsset(
  _prev: AssetState,
  formData: FormData
): Promise<AssetState> {
  const customerId = String(formData.get('customerId') ?? '');
  const assetTag = String(formData.get('assetTag') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim();
  const siteIdRaw = String(formData.get('siteId') ?? '');
  const serial = String(formData.get('serialNumber') ?? '').trim();
  const category = String(formData.get('category') ?? '').trim();
  const equipmentClass = String(formData.get('equipmentClass') ?? '').trim();
  const swlRaw = String(formData.get('swlKg') ?? '').trim();
  // Added 21 Dec 2026 — the asset detail list Larkin asked for, and the fields
  // the customer's report of thorough examination prints.
  const manufacturer = String(formData.get('manufacturer') ?? '').trim();
  const yomRaw = String(formData.get('yearOfManufacture') ?? '').trim();
  const details = String(formData.get('details') ?? '').trim();
  const notes = String(formData.get('notes') ?? '').trim();
  // The three plant attributes (migration 023, Larkin 22 Dec 2026). Only shown
  // on the form for plant, so an absent value here is simply blank — an asset
  // that is not plant posts none of these three.
  const model = String(formData.get('model') ?? '').trim();
  const mastConfiguration = String(formData.get('mastConfiguration') ?? '').trim();
  const reachRaw = String(formData.get('reachMm') ?? '').trim();
  let reachMm: number | null = null;
  if (reachRaw) {
    const n = Number(reachRaw);
    if (!Number.isFinite(n) || n <= 0) {
      return { error: 'Reach must be a positive number of millimetres.' };
    }
    reachMm = Math.round(n);
  }

  if (!customerId) return { error: 'Choose the customer that owns this equipment.' };
  if (!assetTag) return { error: 'Enter the customer’s own asset tag.' };
  if (assetTag.length > 64) return { error: 'The asset tag is too long (64 characters maximum).' };
  if (!description) return { error: 'Enter a description of the equipment.' };

  // Year of manufacture. A year, not a date: the report form asks for "Date of
  // Manufacture" but every one in the wild is filled in with the year, and a
  // date column would need a fabricated day and month that then gets printed.
  let yearOfManufacture: number | null = null;
  if (yomRaw) {
    const n = Number(yomRaw);
    if (!Number.isInteger(n) || n < 1900 || n > 2100) {
      return { error: 'Year of manufacture must be a whole year between 1900 and 2100.' };
    }
    yearOfManufacture = n;
  }

  let swlKg: number | null = null;
  if (swlRaw) {
    const n = Number(swlRaw);
    if (!Number.isFinite(n) || n <= 0) {
      return { error: 'Safe working load must be a positive number of kilograms.' };
    }
    swlKg = Math.round(n);
  }

  // Any staff member may add an asset (migration 014). An examiner records
  // equipment they have found on site; an administrator onboards it from the
  // office. Whoever it is, the database policy is the control — this only gets
  // a readable message in front of the failure.
  const user = await requireStaff();

  // The customer must belong to this tenant — RLS would make a foreign one
  // invisible anyway, so an empty result here means "not yours or not there".
  const customer = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT id FROM customers WHERE id = $1`,
      [customerId]
    );
    return rows[0] as { id: string } | undefined;
  });
  if (!customer) return { error: 'That customer could not be found.' };

  // A site, if given, must be one of this customer's sites.
  let siteId: string | null = null;
  if (siteIdRaw) {
    const site = await withTenant(tenantOf(user), async (c) => {
      const { rows } = await c.query(
        `SELECT id FROM sites WHERE id = $1 AND customer_id = $2`,
        [siteIdRaw, customerId]
      );
      return rows[0] as { id: string } | undefined;
    });
    if (!site) return { error: 'That site does not belong to the chosen customer.' };
    siteId = siteIdRaw;
  }

  let created: { id: string; public_token: string } | null = null;
  let lastError: string | null = null;

  for (let attempt = 0; attempt < 5 && !created; attempt += 1) {
    try {
      created = await withTenant(tenantOf(user), async (c) => {
        const { rows } = await c.query(
          `INSERT INTO assets (organisation_id, customer_id, site_id, asset_tag,
                               serial_number, description, category, swl_kg,
                               equipment_class, public_token,
                               manufacturer, year_of_manufacture, details, notes,
                               model, mast_configuration, reach_mm)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14,
                   $15, $16, $17)
           RETURNING id, public_token`,
          [
            user.organisationId,
            customerId,
            siteId,
            assetTag,
            serial || null,
            description,
            category || null,
            swlKg,
            equipmentClass || null,
            newPublicToken(),
            manufacturer || null,
            yearOfManufacture,
            details || null,
            notes || null,
            model || null,
            mastConfiguration || null,
            reachMm,
          ]
        );
        const row = rows[0] as { id: string; public_token: string };

        await c.query(
          `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                     entity_type, entity_id, detail, outcome)
           VALUES ($1, $2, 'asset.created', 'asset', $3, $4, 'ok')`,
          [user.organisationId, user.userId, row.id, `${assetTag} — ${description}`]
        );
        return row;
      });
    } catch (err) {
      const e = err as { code?: string; message?: string };
      if (e.code === '23505') {
        // Either a duplicate asset tag for this customer (the unique
        // constraint that matters) or an impossibly unlucky token collision.
        // Only the former is worth reporting to the user; retry the latter.
        const constraint = String(e.message ?? '');
        if (constraint.includes('public_token')) {
          lastError = null;
          continue;
        }
        return {
          error: `Asset tag “${assetTag}” is already used for this customer.`,
        };
      }
      if (e.code === '42501') {
        return { error: 'Your role is not permitted to add assets.' };
      }
      return { error: 'The asset could not be added.' };
    }
  }

  if (!created) {
    return {
      error:
        lastError ?? 'A unique public link could not be generated. Please try again.',
    };
  }

  revalidatePath('/app');
  revalidatePath('/app/assets');

  // The photograph, if one was chosen. The asset exists by now, so the photo has
  // an owner; a failure here must not undo the record, because the equipment is
  // real whether or not its picture uploaded. Say so in the message instead.
  let photoNote = '';
  const photo = formData.get('photo');
  if (photo instanceof File && photo.size > 0) {
    const stored = await storeAssetPhoto(
      { userId: user.userId, organisationId: user.organisationId },
      tenantOf(user),
      {
        id: created.id,
        customer_id: customerId,
        organisation_id: user.organisationId,
        asset_tag: assetTag,
      },
      photo,
      formData.get('photoThumb') instanceof File
        ? (formData.get('photoThumb') as File)
        : null
    );
    if ('error' in stored) {
      photoNote = ` The photograph was not saved: ${stored.error}`;
    } else {
      photoNote = ' Photograph added.';
    }
    revalidatePath(`/app/assets/${created.id}`);
  }

  // An examiner who has just recorded a piece of equipment is standing in front
  // of it. Send them straight into the examination rather than back to a
  // register they then have to read the asset out of. Larkin, 16 Dec 2026:
  // "upon adding an asset as an inspector it should ask to perform test
  // straight away."
  if (user.role === 'examiner') {
    redirect(`/app/examine?asset=${created.id}`);
  }
  redirect(
    `/app/assets/${created.id}${photoNote ? `?photo=${photoNote.includes('not saved') ? 'failed' : 'ok'}` : ''}`
  );
}

/**
 * Rotate an asset's public token.
 *
 * Spec Ch.11: the token is rotatable. A label has been photographed, or a
 * customer wants a clean break — issuing a new token retires the old link the
 * moment it commits, because the public page resolves by token alone and the
 * old one no longer matches anything. The asset's existing printed labels stop
 * working, which is the point of rotating.
 *
 * Ch.14 rule 6 ("version, never overwrite") does not apply here: the token is
 * not a record, it is an address. The audit event is what makes the change
 * legible afterwards.
 */
export async function rotatePublicToken(
  _prev: AssetState,
  formData: FormData
): Promise<AssetState> {
  const id = String(formData.get('id') ?? '');
  if (!id) return { error: 'Missing asset.' };

  // Rotating the public link is an UPDATE, and UPDATE on assets is still
  // administrator-only (migration 014 widened INSERT only). Keep the page gate
  // honest rather than letting an examiner reach a button that the database
  // will refuse.
  const user = await requireAdmin();

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE assets SET public_token = $1, updated_at = now() WHERE id = $2`,
        [newPublicToken(), id]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, outcome)
         VALUES ($1, $2, 'asset.token_rotated', 'asset', $3, 'ok')`,
        [user.organisationId, user.userId, id]
      );
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '42501') return { error: 'Your role is not permitted to do that.' };
    return { error: 'The public link could not be rotated.' };
  }

  revalidatePath('/app/assets');
  revalidatePath(`/app/assets/${id}`);
  return { ok: 'A new public link has been issued. Any label printed before now no longer resolves.' };
}

/**
 * The staff-only label data.
 *
 * Spec Ch.11 and the user's instruction: the link is attached to every asset as
 * it is created, and the label data is pulled "as and when required" to program
 * an NFC tag or print a QR code. So this is not a stored artefact — it is a read
 * over the register, produced on demand.
 *
 * It returns the public URL, not just the token, because the thing being
 * written to a tag is the URL. The base is taken from the request so the same
 * screen works on the preview host and on the live domain without a rebuild.
 */
export async function labelRows(ids: string[]): Promise<
  { asset_tag: string; description: string; token: string }[]
> {
  const user = await requireStaff();
  if (ids.length === 0) return [];

  return withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT asset_tag, description, public_token AS token
         FROM assets
        WHERE id = ANY($1::uuid[]) AND deleted_at IS NULL
        ORDER BY asset_tag`,
      [ids]
    );
    return rows as { asset_tag: string; description: string; token: string }[];
  });
}

/**
 * EDIT AN ASSET'S DETAILS.
 *
 * Asked for by Larkin, 21 Dec 2026, with the field list:
 *
 *   "Customer, Customer Full Address, Manufacturer, Asset tag, Description,
 *    Site, Serial number, Category, Equipment class, SWL (kg), YOM, details,
 *    Notes, Last examined, Next due"
 *
 * THE ADD FORM WAS NOT ENOUGH. There is already a register with assets on it,
 * and every one of them was created before manufacturer, YOM, details and notes
 * existed. Without an edit path those columns could only ever be filled in by a
 * database console — which means in practice they would stay empty, and the
 * certificate would print blank boxes for ever.
 *
 * WHAT IS NOT EDITABLE HERE
 *
 *   `last_examined_at`, `next_due_at` and `status` are not on this form. They
 *   are derived: the examination writes them when it is approved (lib/issue.ts).
 *   A hand-typed next-due date is a register that disagrees with its own
 *   certificates, which is the exact failure lib/issue.ts was written to stop.
 *
 *   `organisation_id` is never taken from the form. The tenant comes from the
 *   session, as everywhere else (Ch.13).
 *
 * WHO MAY DO IT
 *
 *   UPDATE on assets is administrator-only (migration 009; migration 014
 *   widened INSERT only). The database policy is the control and this returns a
 *   readable sentence instead of a stack trace.
 */
export async function updateAsset(
  _prev: AssetState,
  formData: FormData
): Promise<AssetState> {
  const id = String(formData.get('id') ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { error: 'Missing asset.' };

  const assetTag = String(formData.get('assetTag') ?? '').trim();
  const description = String(formData.get('description') ?? '').trim();
  const serial = String(formData.get('serialNumber') ?? '').trim();
  const manufacturer = String(formData.get('manufacturer') ?? '').trim();
  const category = String(formData.get('category') ?? '').trim();
  const equipmentClass = String(formData.get('equipmentClass') ?? '').trim();
  const details = String(formData.get('details') ?? '').trim();
  const notes = String(formData.get('notes') ?? '').trim();
  const swlRaw = String(formData.get('swlKg') ?? '').trim();
  const yomRaw = String(formData.get('yearOfManufacture') ?? '').trim();
  const siteIdRaw = String(formData.get('siteId') ?? '');
  // The three plant attributes (migration 023).
  const model = String(formData.get('model') ?? '').trim();
  const mastConfiguration = String(formData.get('mastConfiguration') ?? '').trim();
  const reachRaw = String(formData.get('reachMm') ?? '').trim();
  let reachMm: number | null = null;
  if (reachRaw) {
    const n = Number(reachRaw);
    if (!Number.isFinite(n) || n <= 0) {
      return { error: 'Reach must be a positive number of millimetres.' };
    }
    reachMm = Math.round(n);
  }

  if (!assetTag) return { error: 'Enter the customer’s own asset tag.' };
  if (assetTag.length > 64) return { error: 'The asset tag is too long (64 characters maximum).' };
  if (!description) return { error: 'Enter a description of the equipment.' };

  let swlKg: number | null = null;
  if (swlRaw) {
    const n = Number(swlRaw);
    if (!Number.isFinite(n) || n <= 0) {
      return { error: 'Safe working load must be a positive number of kilograms.' };
    }
    swlKg = Math.round(n);
  }

  let yearOfManufacture: number | null = null;
  if (yomRaw) {
    const n = Number(yomRaw);
    if (!Number.isInteger(n) || n < 1900 || n > 2100) {
      return { error: 'Year of manufacture must be a whole year between 1900 and 2100.' };
    }
    yearOfManufacture = n;
  }

  const user = await requireStaff();

  try {
    await withTenant(tenantOf(user), async (c) => {
      // The site, if given, must be one of THIS asset's customer's sites. Read
      // the customer from the row rather than from the form: a tampered form
      // could otherwise attach a site belonging to somebody else.
      const existing = await c.query<{ customer_id: string }>(
        `SELECT customer_id FROM assets WHERE id = $1 AND deleted_at IS NULL`,
        [id]
      );
      if (existing.rows.length === 0) {
        throw Object.assign(new Error('nf'), { code: 'NF' });
      }
      const customerId = existing.rows[0].customer_id;

      let siteId: string | null = null;
      if (siteIdRaw) {
        const site = await c.query(
          `SELECT id FROM sites WHERE id = $1 AND customer_id = $2`,
          [siteIdRaw, customerId]
        );
        if (site.rows.length === 0) {
          throw Object.assign(new Error('site'), { code: 'SITE' });
        }
        siteId = siteIdRaw;
      }

      await c.query(
        `UPDATE assets
            SET asset_tag = $2,
                description = $3,
                serial_number = $4,
                manufacturer = $5,
                category = $6,
                equipment_class = $7,
                swl_kg = $8,
                year_of_manufacture = $9,
                details = $10,
                notes = $11,
                site_id = $12,
                model = $13,
                mast_configuration = $14,
                reach_mm = $15,
                updated_at = now()
          WHERE id = $1`,
        [
          id,
          assetTag,
          description,
          serial || null,
          manufacturer || null,
          category || null,
          equipmentClass || null,
          swlKg,
          yearOfManufacture,
          details || null,
          notes || null,
          siteId,
          model || null,
          mastConfiguration || null,
          reachMm,
        ]
      );

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'asset.updated', 'asset', $3, $4, 'ok')`,
        [user.organisationId, user.userId, id, `${assetTag} — ${description}`]
      );
    });
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === 'NF') return { error: 'That asset could not be found.' };
    if (e.code === 'SITE') return { error: 'That site does not belong to this asset’s customer.' };
    if (e.code === '23505') {
      return { error: `Asset tag “${assetTag}” is already used for this customer.` };
    }
    if (e.code === '42501') {
      return { error: 'Only an administrator can change an asset’s details.' };
    }
    return { error: 'The asset could not be saved.' };
  }

  revalidatePath(`/app/assets/${id}`);
  revalidatePath('/app');
  revalidatePath('/app/labels');
  return { ok: 'Asset details saved.' };
}
