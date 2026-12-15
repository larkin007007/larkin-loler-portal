'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { issueCertificate } from '@/lib/issue';

/**
 * Approve a queued examination — this is the step that turns a record into a
 * certificate. Append-only: a decision is a new row in inspection_reviews, the
 * inspection itself is never updated (Ch.12 D5).
 *
 * Approving is not just a status change. It renders the report of thorough
 * examination, stores the bytes, records the document and moves the asset's
 * status and next-due date. See src/lib/issue.ts.
 */
export async function approveInspection(formData: FormData) {
  const id = String(formData.get('id') ?? '');
  if (!id) return;
  const user = await requireStaff();
  if (!isAdmin(user.role)) return; // only an administrator may approve

  const outcome = await issueCertificate(tenantOf(user), id, user.name);

  revalidatePath('/app/inspections');
  revalidatePath('/app');
  revalidatePath('/portal/certificates');

  // A silent failure here is how a register ends up claiming a certificate it
  // cannot produce. Say what happened.
  if (!outcome.ok) {
    redirect(`/app/inspections?issue=${encodeURIComponent(outcome.reason)}`);
  }
  redirect(
    `/app/inspections?issued=${encodeURIComponent(outcome.reference)}&status=${outcome.status}`
  );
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
