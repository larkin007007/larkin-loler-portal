'use server';

import { revalidatePath } from 'next/cache';
import { requireUser, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';

/**
 * Enable or disable public visibility for one customer.
 *
 * Decision (sign-off): "public visibility optional but only administrator can
 * enable - disable per customer." Enforced twice: here the role is checked, and
 * the database trigger `guard_public_visibility` refuses the UPDATE for anyone
 * below admin and writes its own audit row. Hiding a control is not
 * authorisation (Ch.13).
 */
export async function setPublicVisibility(formData: FormData) {
  const customerId = String(formData.get('customerId') ?? '');
  const value = String(formData.get('value') ?? '');
  if (!customerId || !['opt_in', 'opt_out'].includes(value)) return;

  const user = await requireUser();
  if (!isAdmin(user.role)) return; // administrators only — and the DB agrees

  await withTenant(tenantOf(user), async (c) => {
    await c.query(
      `UPDATE customers SET public_visibility_override = $1 WHERE id = $2`,
      [value, customerId]
    );
  });
  revalidatePath('/app/customers');
}
