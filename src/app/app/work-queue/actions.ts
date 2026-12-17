'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';

/**
 * Taking something off the examination work queue.
 *
 * Removing a queue entry is not deleting anything that happened. `exam_queue` is
 * a bookmark list (migration 018 says so at length): the entry is a note saying
 * "look at this next", and the asset, its examinations and its certificate are
 * untouched. That is why this can be an ordinary staff action with no
 * confirmation dialog and no audit trail beyond the one line below — it is the
 * same weight as unticking a box.
 *
 * The audit line is still written. Not because removing a bookmark is
 * interesting, but because "who emptied the work queue on Friday" is a question
 * somebody asks when a job was missed, and it costs one insert to be able to
 * answer it.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type QueueState = { ok?: string; error?: string };

/**
 * Remove one entry by its queue id.
 *
 * Deliberately by `exam_queue.id` and not by `asset_id`: a queue entry has its
 * own identity, and the same asset can be queued again later after it has been
 * examined. Removing "the entry for this asset" would then be ambiguous.
 */
export async function removeFromQueue(
  _prev: QueueState,
  formData: FormData
): Promise<QueueState> {
  const user = await requireStaff();

  const id = String(formData.get('id') ?? '');
  if (!UUID.test(id)) return { error: 'That entry could not be found.' };

  try {
    const gone = await withTenant(tenantOf(user), async (c) => {
      const { rows } = await c.query<{ asset_tag: string }>(
        `DELETE FROM exam_queue q
          USING assets a
          WHERE q.id = $1
            AND a.id = q.asset_id
         RETURNING a.asset_tag`,
        [id]
      );

      if (rows.length === 0) return null;

      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'asset.queue_removed', 'asset', $3, 'ok')`,
        [user.organisationId, user.userId, `${rows[0].asset_tag} taken off the work queue`]
      );

      return rows[0].asset_tag;
    });

    if (gone === null) {
      // RLS makes a foreign or already-removed id indistinguishable. Both
      // answers are the same sentence: it is not on the queue any more.
      return { ok: 'That entry is no longer on the queue.' };
    }

    revalidatePath('/app/work-queue');
    revalidatePath('/app');
    return { ok: `${gone} taken off the queue.` };
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '42501') {
      return { error: 'Your role cannot change the work queue.' };
    }
    return { error: 'That entry could not be removed.' };
  }
}

/**
 * Remove everything on the queue for one customer.
 *
 * This is the "we did that visit" button. A customer with forty assets on the
 * queue is a job, not forty decisions, and clearing it one row at a time is the
 * kind of task that gets half done.
 */
export async function clearQueueForCustomer(
  _prev: QueueState,
  formData: FormData
): Promise<QueueState> {
  const user = await requireStaff();

  const customerId = String(formData.get('customerId') ?? '');
  if (!UUID.test(customerId)) return { error: 'That customer could not be found.' };

  try {
    const result = await withTenant(tenantOf(user), async (c) => {
      const name = await c.query<{ name: string }>(
        `SELECT name FROM customers WHERE id = $1`,
        [customerId]
      );
      if (name.rows.length === 0) return null;

      const { rows } = await c.query<{ n: string }>(
        `WITH gone AS (
           DELETE FROM exam_queue
            WHERE customer_id = $1
        RETURNING 1)
         SELECT count(*) AS n FROM gone`,
        [customerId]
      );

      const n = Number(rows[0]?.n ?? 0);
      if (n > 0) {
        await c.query(
          `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                     entity_type, detail, outcome)
           VALUES ($1, $2, 'asset.queue_cleared', 'customer', $3, 'ok')`,
          [
            user.organisationId,
            user.userId,
            `${n} assets taken off the work queue for ${name.rows[0].name}`,
          ]
        );
      }

      return { n, name: name.rows[0].name };
    });

    if (result === null) return { error: 'That customer could not be found.' };

    revalidatePath('/app/work-queue');
    revalidatePath('/app');

    return {
      ok:
        result.n === 0
          ? `Nothing was queued for ${result.name}.`
          : `Cleared ${result.n} entr${result.n === 1 ? 'y' : 'ies'} for ${result.name}.`,
    };
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '42501') {
      return { error: 'Your role cannot change the work queue.' };
    }
    return { error: 'The queue could not be cleared.' };
  }
}
