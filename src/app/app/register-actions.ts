'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff, tenantOf, isAdmin, type SessionUser } from '@/lib/auth';
import { withTenant } from '@/lib/db';

/**
 * Bulk actions on the asset register.
 *
 * Spec Ch.9 sizes the register at 20,000 rows and asks for "bulk select" and
 * "CSV in and out"; the spec's administrator group is defined by "bulk work
 * across 20,000 assets". So the bulk bar is not a shortcut — it is the way an
 * administrator is expected to use the screen. Changing forty assets one at a
 * time is forty page loads and forty chances to change the wrong one.
 *
 * WHAT EACH ACTION IS ALLOWED TO DO
 *
 *   addToQueue   — any staff role. A work list is a bookmark, not a statutory
 *                  record; exam_queue has its own policy for this (migration
 *                  018). ON CONFLICT DO NOTHING, so selecting an asset that is
 *                  already queued is not an error.
 *   setCustomer  — administrators only. `assets.customer_id` is a fact about
 *                  ownership; migration 009's assets_update_admin policy is the
 *                  real control, this only turns a refusal into a sentence.
 *   setSite      — administrators only, and the site must belong to the same
 *                  customer as the asset. `sites.customer_id` is what makes a
 *                  site mean anything: an asset at another company's yard is a
 *                  data fault that would print on a certificate.
 *
 * THE ONE SUBTLETY: asset_tag IS UNIQUE PER CUSTOMER
 *
 *   `UNIQUE (customer_id, asset_tag)` — because FLT-001 may exist at two
 *   customers but not twice at one. So a bulk move of assets to a customer that
 *   already has a FLT-001 fails, and it fails on whichever row hits the
 *   constraint first. The whole move happens in one transaction, so it is all
 *   or nothing: a partial move would leave the register in a state nobody
 *   chose. The error names the tag so the person can fix it.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type BulkResult = {
  ok?: string;
  error?: string;
  /** how many rows the action actually changed, when it is not the selection size */
  changed?: number;
};

/**
 * Parse the selected ids out of the form.
 *
 * The checkbox value is an asset id. Anything that is not a uuid is dropped
 * rather than passed on: the ids reach `= ANY($1::uuid[])`, and a malformed
 * one would fail the whole cast with a message about uuid syntax that tells
 * the user nothing.
 */
function selectedIds(formData: FormData): string[] {
  const raw = formData.getAll('ids');
  const seen = new Set<string>();
  for (const v of raw) {
    const s = String(v);
    if (UUID.test(s)) seen.add(s);
  }
  return [...seen];
}

function messageFrom(err: unknown, fallback: string): string {
  const e = err as { code?: string; message?: string; constraint?: string };
  if (e.code === '42501') {
    return 'Your role cannot make that change. Only an administrator can change which customer or site an asset belongs to.';
  }
  if (e.code === '23505') {
    // The unique (customer_id, asset_tag) constraint.
    return (
      e.message?.includes('asset_tag') || e.constraint?.includes('asset_tag')
        ? 'That customer already has an asset with one of these tags. The move was not made — no assets were changed.'
        : 'That change would duplicate a record. Nothing was changed.'
    );
  }
  return fallback;
}

/**
 * Put the selected assets on the examination work queue.
 *
 * Uses `unnest` with a LEFT JOIN against what is already queued, so the answer
 * can say "12 added, 3 already on the list" rather than claiming 15 and leaving
 * the person to wonder why the count did not move.
 */
export async function addToQueue(
  _prev: BulkResult,
  formData: FormData
): Promise<BulkResult> {
  const user = await requireStaff();
  const ids = selectedIds(formData);
  if (ids.length === 0) return { error: 'Select at least one asset.' };

  const note = String(formData.get('note') ?? '').trim().slice(0, 500);

  try {
    const inserted = await withTenant(tenantOf(user), async (c) => {
      // customer_id is read from the asset, not sent by the browser. A browser
      // choosing the customer for an asset is the bug this whole system avoids
      // (Ch.13: "one forgotten clause in one new endpoint is a cross-tenant
      // data leak").
      const { rows } = await c.query<{ id: string }>(
        `INSERT INTO exam_queue (organisation_id, customer_id, asset_id, queued_by, note)
         SELECT a.organisation_id, a.customer_id, a.id, $2, $3
           FROM assets a
          WHERE a.id = ANY($1::uuid[])
            AND a.deleted_at IS NULL
         ON CONFLICT (organisation_id, asset_id) DO NOTHING
         RETURNING id`,
        [ids, user.userId, note || null]
      );

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'asset.queue_added', 'asset', $3, 'ok')`,
        [
          user.organisationId,
          user.userId,
          `${rows.length} of ${ids.length} selected assets queued for examination`,
        ]
      );

      return rows.length;
    });

    revalidatePath('/app');
    revalidatePath('/app/queue-list');

    const already = ids.length - inserted;
    if (inserted === 0) {
      return {
        ok: `All ${ids.length} were already on the queue. Nothing to add.`,
        changed: 0,
      };
    }
    return {
      ok:
        `Added ${inserted} to the queue.` +
        (already > 0 ? ` ${already} were already on it.` : ''),
      changed: inserted,
    };
  } catch (err) {
    return { error: messageFrom(err, 'Those assets could not be queued.') };
  }
}

/** Move the selected assets to a different customer. */
export async function setCustomer(
  _prev: BulkResult,
  formData: FormData
): Promise<BulkResult> {
  const user: SessionUser = await requireStaff();
  // A visible check for a better sentence; assets_update_admin is the control.
  if (!isAdmin(user.role)) {
    return {
      error: 'Only an administrator can change which customer an asset belongs to.',
    };
  }

  const ids = selectedIds(formData);
  const customerId = String(formData.get('customerId') ?? '');
  if (ids.length === 0) return { error: 'Select at least one asset.' };
  if (!UUID.test(customerId)) return { error: 'Choose a customer.' };

  try {
    const moved = await withTenant(tenantOf(user), async (c) => {
      // The customer must be this tenant's. RLS would give zero rows for a
      // foreign one and the UPDATE would silently change nothing, so it is
      // checked first to produce an answer instead of a shrug.
      const target = await c.query(
        `SELECT id, name FROM customers WHERE id = $1`,
        [customerId]
      );
      if (target.rows.length === 0) return null;

      // A site belongs to a customer. Moving an asset to another customer
      // without clearing its site would leave the asset sitting at a yard that
      // belongs to somebody else — which then prints on the certificate.
      const { rows } = await c.query<{ id: string }>(
        `UPDATE assets
            SET customer_id = $2,
                site_id     = NULL,
                updated_at  = now()
          WHERE id = ANY($1::uuid[])
            AND deleted_at IS NULL
            AND customer_id <> $2
        RETURNING id`,
        [ids, customerId]
      );

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'asset.customer_changed', 'asset', $3, 'ok')`,
        [
          user.organisationId,
          user.userId,
          `${rows.length} assets moved to customer ${target.rows[0].name}` +
            (rows.length > 0 ? '; site cleared' : ''),
        ]
      );

      return { changed: rows.length, name: target.rows[0].name as string };
    });

    if (moved === null) {
      return { error: 'That customer could not be found.' };
    }

    revalidatePath('/app');

    if (moved.changed === 0) {
      return { ok: `All of the selected assets already belong to ${moved.name}.` };
    }
    return {
      ok:
        `Moved ${moved.changed} asset${moved.changed === 1 ? '' : 's'} to ` +
        `${moved.name}. Any site was cleared, because a site belongs to one customer.`,
      changed: moved.changed,
    };
  } catch (err) {
    return { error: messageFrom(err, 'The customer could not be changed.') };
  }
}

/** Move the selected assets to a different site. */
export async function setSite(
  _prev: BulkResult,
  formData: FormData
): Promise<BulkResult> {
  const user = await requireStaff();
  if (!isAdmin(user.role)) {
    return { error: 'Only an administrator can change where an asset is kept.' };
  }

  const ids = selectedIds(formData);
  const siteIdRaw = String(formData.get('siteId') ?? '');
  const clear = siteIdRaw === '';
  if (ids.length === 0) return { error: 'Select at least one asset.' };
  if (!clear && !UUID.test(siteIdRaw)) return { error: 'Choose a location.' };

  try {
    const result = await withTenant(tenantOf(user), async (c) => {
      if (clear) {
        const { rows } = await c.query<{ id: string }>(
          `UPDATE assets
              SET site_id = NULL, updated_at = now()
            WHERE id = ANY($1::uuid[])
              AND deleted_at IS NULL
              AND site_id IS NOT NULL
          RETURNING id`,
          [ids]
        );
        return { changed: rows.length, name: 'no location' as string, refused: 0 };
      }

      const site = await c.query<{ customer_id: string; name: string }>(
        `SELECT customer_id, name FROM sites WHERE id = $1`,
        [siteIdRaw]
      );
      if (site.rows.length === 0) return null;

      // The site's customer is the boundary. An asset at a site belonging to a
      // different customer is not a location, it is a contradiction — and it
      // would appear on the certificate.
      const { rows } = await c.query<{ id: string }>(
        `UPDATE assets
            SET site_id = $2, updated_at = now()
          WHERE id = ANY($1::uuid[])
            AND deleted_at IS NULL
            AND customer_id = $3
            AND site_id IS DISTINCT FROM $2
        RETURNING id`,
        [ids, siteIdRaw, site.rows[0].customer_id]
      );

      const refused = await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM assets
          WHERE id = ANY($1::uuid[]) AND customer_id <> $2 AND deleted_at IS NULL`,
        [ids, site.rows[0].customer_id]
      );

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'asset.site_changed', 'asset', $3, 'ok')`,
        [
          user.organisationId,
          user.userId,
          `${rows.length} assets moved to site ${site.rows[0].name}`,
        ]
      );

      return {
        changed: rows.length,
        name: site.rows[0].name,
        refused: Number(refused.rows[0]?.n ?? 0),
      };
    });

    if (result === null) return { error: 'That location could not be found.' };

    revalidatePath('/app');

    if (result.changed === 0 && result.refused > 0) {
      return {
        error:
          `${result.refused} of the selected assets belong to a different customer ` +
          `from ${result.name}, so they were not moved. A site belongs to one customer.`,
      };
    }
    if (result.changed === 0) {
      return { ok: `Those assets are already at ${result.name}.` };
    }
    return {
      ok:
        `Moved ${result.changed} asset${result.changed === 1 ? '' : 's'} to ` +
        `${result.name}.` +
        (result.refused > 0
          ? ` ${result.refused} were skipped — they belong to a different customer.`
          : ''),
      changed: result.changed,
    };
  } catch (err) {
    return { error: messageFrom(err, 'The location could not be changed.') };
  }
}
