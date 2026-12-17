'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff, tenantOf, isAdmin, type SessionUser } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { buildWhere, type RegisterFilter } from '@/lib/register-query';
import { filterFromForm } from '@/lib/register-params';

/**
 * Bulk actions on the asset register.
 *
 * Spec Ch.9 sizes the register at 20,000 rows and asks for "bulk select" and
 * "CSV in and out"; the spec's administrator group is defined by "bulk work
 * across 20,000 assets". So the bulk bar is not a shortcut — it is the way an
 * administrator is expected to use the screen.
 *
 * WHAT A SELECTION IS, AND THE CHANGE OF 17 DEC 2026
 *
 * The register is now paged, and Larkin asked for a selection that can reach
 * past the page: "option to select all from the current page as well as all
 * pages to enable any change, push or print commands".
 *
 * So a selection is one of two things, and the difference matters more than it
 * looks:
 *
 *   SELECTION_IDS   a list of asset ids that were ticked. Sent as hidden inputs.
 *   SELECTION_ALL   "every asset matching this filter". The ids are NOT sent;
 *                   the filter is, and the server rebuilds the set with the same
 *                   buildWhere() the screen used.
 *
 * The second is the dangerous one, so it is built the cautious way: the browser
 * never sends an id list for it, only the filter, and the server derives the
 * rows. There is no request shape in which a caller can name arbitrary rows and
 * have them treated as "everything".
 *
 * The cap below exists because "select all" on 100,000 rows followed by "change
 * customer" is one click and one very long transaction. The refusal says why
 * and says what to do about it.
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

/** How many rows "select all matching" may act on, per action. */
const MAX_ALL_QUEUE = 25_000;
const MAX_ALL_MOVE = 5_000;

export type BulkResult = {
  ok?: string;
  error?: string;
  /** how many rows the action actually changed, when it is not the selection size */
  changed?: number;
};

/**
 * A selection, as it arrives from the browser.
 *
 * `mode` is 'all' or 'ids'. Anything else is treated as 'ids' with whatever was
 * sent, which is the safe direction.
 */
type Selection =
  | { mode: 'ids'; ids: string[] }
  | { mode: 'all'; filter: RegisterFilter; exclude: string[] };

function selectionFrom(formData: FormData): Selection {
  if (String(formData.get('mode') ?? '') === 'all') {
    const exclude = formData
      .getAll('ids')
      .map((v) => String(v))
      .filter((s) => UUID.test(s));

    // The filter arrives as `f_q`, `f_status`, `f_customerId`, … — the same
    // field-per-filter shape the screen reads off the URL, so the set the
    // server rebuilds is the set the screen was showing.
    return { mode: 'all', exclude, filter: filterFromForm(formData) };
  }

  const seen = new Set<string>();
  for (const v of formData.getAll('ids')) {
    const s = String(v);
    if (UUID.test(s)) seen.add(s);
  }
  return { mode: 'ids', ids: [...seen] };
}

/**
 * How big a selection is, and the SQL that names it.
 *
 * The 'ids' case binds an array and uses `= ANY`. The 'all' case inlines the
 * same buildWhere() the screen used, plus `id <> ALL(excluded)` for any row
 * that was ticked off after "select all" was pressed.
 */
function selectionSql(sel: Selection, params: unknown[]): string {
  if (sel.mode === 'ids') {
    params.push(sel.ids);
    // `deleted_at IS NULL` here as well as in buildWhere(), so a deleted id in
    // an old bookmark is counted the same way in both modes.
    return `(a.id = ANY($${params.length}::uuid[]) AND a.deleted_at IS NULL)`;
  }

  // buildWhere() already writes `a.`-prefixed columns, so no aliasing is needed.
  const where = buildWhere(sel.filter, params);
  if (sel.exclude.length > 0) {
    params.push(sel.exclude);
    return `(${where}\n      AND a.id <> ALL($${params.length}::uuid[]))`;
  }
  return `(${where})`;
}

/** The number of rows the selection names, counted in the database. */
async function countSelection(
  c: import('pg').PoolClient,
  sel: Selection
): Promise<number> {
  const params: unknown[] = [];
  const cond = selectionSql(sel, params);
  const { rows } = await c.query<{ n: string }>(
    `SELECT count(*) AS n FROM assets a WHERE ${cond}`,
    params
  );
  return Number(rows[0]?.n ?? 0);
}

function messageFrom(err: unknown, fallback: string): string {
  const e = err as { code?: string; message?: string; constraint?: string };
  if (e.code === '42501') {
    return 'Your role cannot make that change. Only an administrator can change which customer or site an asset belongs to.';
  }
  if (e.code === '23505') {
    // The unique (customer_id, asset_tag) constraint.
    return e.message?.includes('asset_tag') || e.constraint?.includes('asset_tag')
      ? 'That customer already has an asset with one of these tags. The move was not made — no assets were changed.'
      : 'That change would duplicate a record. Nothing was changed.';
  }
  if (e.code === '57014') {
    return 'That took too long and was cancelled. Nothing was changed — narrow the filter and try again.';
  }
  return fallback;
}

/**
 * Put the selected assets on the examination work queue.
 *
 * Uses ON CONFLICT DO NOTHING so an asset that is already queued is not an
 * error, and reports added vs already-queued rather than claiming the selection
 * size and leaving the person to wonder why the count did not move.
 *
 * The RETURNING is wrapped in a CTE that counts instead of returning rows: with
 * "select all matching" that could be 25,000 rows travelling back for no reason
 * when the only thing wanted is a number.
 */
export async function addToQueue(
  _prev: BulkResult,
  formData: FormData
): Promise<BulkResult> {
  const user = await requireStaff();
  const sel = selectionFrom(formData);
  if (sel.mode === 'ids' && sel.ids.length === 0) {
    return { error: 'Select at least one asset.' };
  }

  const note = String(formData.get('note') ?? '').trim().slice(0, 500);

  try {
    const outcome = await withTenant(tenantOf(user), async (c) => {
      const wanted = await countSelection(c, sel);
      if (wanted === 0) return { wanted: 0, added: 0 };
      if (sel.mode === 'all' && wanted > MAX_ALL_QUEUE) {
        return { wanted, added: -1 };
      }

      const params: unknown[] = [user.userId, note || null];
      const cond = selectionSql(sel, params);

      // customer_id is read from the asset, not sent by the browser. A browser
      // choosing the customer for an asset is the bug this whole system avoids
      // (Ch.13: "one forgotten clause in one new endpoint is a cross-tenant
      // data leak").
      const { rows } = await c.query<{ n: string }>(
        `WITH ins AS (
           INSERT INTO exam_queue (organisation_id, customer_id, asset_id, queued_by, note)
           SELECT a.organisation_id, a.customer_id, a.id, $1, $2
             FROM assets a
            WHERE ${cond}
           ON CONFLICT (organisation_id, asset_id) DO NOTHING
           RETURNING 1
         )
         SELECT count(*) AS n FROM ins`,
        params
      );

      const added = Number(rows[0]?.n ?? 0);

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'asset.queue_added', 'asset', $3, 'ok')`,
        [
          user.organisationId,
          user.userId,
          `${added} of ${wanted} selected assets queued for examination`,
        ]
      );

      return { wanted, added };
    });

    revalidatePath('/app');
    revalidatePath('/app/work-queue');

    if (outcome.added === -1) {
      return {
        error:
          `That selection is ${outcome.wanted.toLocaleString('en-GB')} assets. The work queue takes at most ` +
          `${MAX_ALL_QUEUE.toLocaleString('en-GB')} at once — narrow the filter and add them in batches.`,
      };
    }
    if (outcome.wanted === 0) {
      return { error: 'There is nothing in that selection any more. Reload the register.' };
    }

    const already = outcome.wanted - outcome.added;
    if (outcome.added === 0) {
      return {
        ok: `All ${outcome.wanted} were already on the queue. Nothing to add.`,
        changed: 0,
      };
    }
    return {
      ok:
        `Added ${outcome.added} to the queue.` +
        (already > 0 ? ` ${already} were already on it.` : ''),
      changed: outcome.added,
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

  const sel = selectionFrom(formData);
  const customerId = String(formData.get('customerId') ?? '');
  if (sel.mode === 'ids' && sel.ids.length === 0) {
    return { error: 'Select at least one asset.' };
  }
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

      const wanted = await countSelection(c, sel);
      if (wanted === 0) return { changed: 0, name: '', wanted: 0, tooMany: false };
      if (sel.mode === 'all' && wanted > MAX_ALL_MOVE) {
        return { changed: -1, name: target.rows[0].name as string, wanted, tooMany: true };
      }

      const params: unknown[] = [customerId];
      const cond = selectionSql(sel, params);

      // A site belongs to a customer. Moving an asset to another customer
      // without clearing its site would leave the asset sitting at a yard that
      // belongs to somebody else — which then prints on the certificate.
      const { rows } = await c.query<{ n: string }>(
        `WITH upd AS (
           UPDATE assets a
              SET customer_id = $1,
                  site_id     = NULL,
                  updated_at  = now()
            WHERE ${cond}
              AND a.customer_id <> $1
           RETURNING 1
         )
         SELECT count(*) AS n FROM upd`,
        params
      );

      const changed = Number(rows[0]?.n ?? 0);

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'asset.customer_changed', 'asset', $3, 'ok')`,
        [
          user.organisationId,
          user.userId,
          `${changed} assets moved to customer ${target.rows[0].name}` +
            (changed > 0 ? '; site cleared' : ''),
        ]
      );

      return {
        changed,
        name: target.rows[0].name as string,
        wanted,
        tooMany: false,
      };
    });

    if (moved === null) {
      return { error: 'That customer could not be found.' };
    }
    if (moved.tooMany) {
      return {
        error:
          `That selection is ${moved.wanted.toLocaleString('en-GB')} assets. Moving more than ` +
          `${MAX_ALL_MOVE.toLocaleString('en-GB')} to one customer at once is not allowed — narrow the filter first.`,
      };
    }

    revalidatePath('/app');

    if (moved.wanted === 0) {
      return { error: 'There is nothing in that selection any more. Reload the register.' };
    }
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

  const sel = selectionFrom(formData);
  const siteIdRaw = String(formData.get('siteId') ?? '');
  const clear = siteIdRaw === '';
  if (sel.mode === 'ids' && sel.ids.length === 0) {
    return { error: 'Select at least one asset.' };
  }
  if (!clear && !UUID.test(siteIdRaw)) return { error: 'Choose a location.' };

  try {
    const result = await withTenant(tenantOf(user), async (c) => {
      const wanted = await countSelection(c, sel);
      if (wanted === 0) {
        return { changed: 0, name: '', refused: 0, wanted: 0, tooMany: false };
      }
      if (sel.mode === 'all' && wanted > MAX_ALL_MOVE) {
        return {
          changed: -1,
          name: clear ? 'no location' : '',
          refused: 0,
          wanted,
          tooMany: true,
        };
      }

      if (clear) {
        const params: unknown[] = [];
        const cond = selectionSql(sel, params);
        const { rows } = await c.query<{ n: string }>(
          `WITH upd AS (
             UPDATE assets a
                SET site_id = NULL, updated_at = now()
              WHERE ${cond}
                AND a.site_id IS NOT NULL
             RETURNING 1
           )
           SELECT count(*) AS n FROM upd`,
          params
        );
        const changed = Number(rows[0]?.n ?? 0);
        await audit(c, user, `${changed} assets had their site cleared`);
        return { changed, name: 'no location', refused: 0, wanted, tooMany: false };
      }

      const site = await c.query<{ customer_id: string; name: string }>(
        `SELECT customer_id, name FROM sites WHERE id = $1`,
        [siteIdRaw]
      );
      if (site.rows.length === 0) return null;

      // The site's customer is the boundary. An asset at a site belonging to a
      // different customer is not a location, it is a contradiction — and it
      // would appear on the certificate.
      const params: unknown[] = [siteIdRaw, site.rows[0].customer_id];
      const cond = selectionSql(sel, params);
      const { rows } = await c.query<{ n: string }>(
        `WITH upd AS (
           UPDATE assets a
              SET site_id = $1, updated_at = now()
            WHERE ${cond}
              AND a.customer_id = $2
              AND a.site_id IS DISTINCT FROM $1
           RETURNING 1
         )
         SELECT count(*) AS n FROM upd`,
        params
      );
      const changed = Number(rows[0]?.n ?? 0);

      const refusedParams: unknown[] = [site.rows[0].customer_id];
      const refusedCond = selectionSql(sel, refusedParams);
      const refused = await c.query<{ n: string }>(
        `SELECT count(*) AS n FROM assets a
          WHERE ${refusedCond} AND a.customer_id <> $1`,
        refusedParams
      );

      const refusedCount = Number(refused.rows[0]?.n ?? 0);

      await audit(
        c,
        user,
        `${changed} assets moved to site ${site.rows[0].name}`
      );

      return {
        changed,
        name: site.rows[0].name as string,
        refused: refusedCount,
        wanted,
        tooMany: false,
      };
    });

    if (result === null) return { error: 'That location could not be found.' };
    if (result.tooMany) {
      return {
        error:
          `That selection is ${result.wanted.toLocaleString('en-GB')} assets. Moving more than ` +
          `${MAX_ALL_MOVE.toLocaleString('en-GB')} at once is not allowed — narrow the filter first.`,
      };
    }

    revalidatePath('/app');

    if (result.wanted === 0) {
      return { error: 'There is nothing in that selection any more. Reload the register.' };
    }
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

async function audit(
  c: import('pg').PoolClient,
  user: SessionUser,
  detail: string
): Promise<void> {
  await c.query(
    `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                               entity_type, detail, outcome)
     VALUES ($1, $2, 'asset.site_changed', 'asset', $3, 'ok')`,
    [user.organisationId, user.userId, detail]
  );
}
