'use server';

import { revalidatePath } from 'next/cache';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';

/**
 * Approve a queued examination — this is the step that turns a record into a
 * certificate. Append-only: a decision is a new row in inspection_reviews, the
 * inspection itself is never updated (Ch.12 D5).
 */
export async function approveInspection(formData: FormData) {
  const id = String(formData.get('id') ?? '');
  if (!id) return;
  const user = await requireStaff();
  if (!isAdmin(user.role)) return; // only an administrator may approve

  await withTenant(tenantOf(user), async (c) => {
    await c.query(
      `INSERT INTO inspection_reviews (organisation_id, inspection_id, reviewer_id, decision)
       VALUES ($1, $2, $3, 'approved')`,
      [user.organisationId, id, user.userId]
    );
    await c.query(
      `INSERT INTO audit_events (organisation_id, actor_user_id, action, entity_type, entity_id, outcome)
       VALUES ($1, $2, 'inspection.approved', 'inspection', $3, 'ok')`,
      [user.organisationId, user.userId, id]
    );
  });
  revalidatePath('/app/inspections');
}

export async function returnInspection(formData: FormData) {
  const id = String(formData.get('id') ?? '');
  if (!id) return;
  const user = await requireStaff();
  if (!isAdmin(user.role)) return;

  await withTenant(tenantOf(user), async (c) => {
    await c.query(
      `INSERT INTO inspection_reviews (organisation_id, inspection_id, reviewer_id, decision, note)
       VALUES ($1, $2, $3, 'returned', 'returned for correction')`,
      [user.organisationId, id, user.userId]
    );
    await c.query(
      `INSERT INTO audit_events (organisation_id, actor_user_id, action, entity_type, entity_id, outcome)
       VALUES ($1, $2, 'inspection.returned', 'inspection', $3, 'ok')`,
      [user.organisationId, user.userId, id]
    );
  });
  revalidatePath('/app/inspections');
}
