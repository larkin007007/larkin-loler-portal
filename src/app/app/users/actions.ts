'use server';

import { revalidatePath } from 'next/cache';
import bcrypt from 'bcryptjs';
import { requireAdmin, tenantOf } from '@/lib/auth';
import { withTenant, withAuthRole } from '@/lib/db';

/**
 * Revoke every live session for a user.
 *
 * `loler_app` has no privilege on `web_sessions` — by design, it is keyed by
 * the SHA-256 of a 256-bit token and only the auth role reads it. So this runs
 * through `withAuthRole`.
 */
async function revokeSessions(userId: string): Promise<void> {
  await withAuthRole(async (c) => {
    await c.query(
      `UPDATE web_sessions SET revoked_at = now()
        WHERE user_id = $1 AND revoked_at IS NULL`,
      [userId]
    );
  });
}

export type UserState = { error?: string; ok?: string };

const STAFF_ROLES = ['platform_admin', 'admin', 'examiner'] as const;
const CUSTOMER_ROLES = ['customer_admin', 'customer_viewer'] as const;

const COST = 12; // same cost the seed and the login path use

/**
 * Create a user.
 *
 * The database is the authority, not this function: migration 009's
 * `users_guard_privileged_columns` trigger refuses a staff role from a
 * customer_admin and refuses a platform_admin from anyone but a platform_admin.
 * The checks here exist only to give a readable message instead of a
 * 42501 from the driver.
 */
export async function createUser(
  _prev: UserState,
  formData: FormData
): Promise<UserState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const name = String(formData.get('name') ?? '').trim();
  const role = String(formData.get('role') ?? '');
  const customerIdRaw = String(formData.get('customerId') ?? '');
  const password = String(formData.get('password') ?? '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: 'Enter a valid email address.' };
  }
  if (name.length < 2) return { error: 'Enter the user’s name.' };
  if (
    ![...STAFF_ROLES, ...CUSTOMER_ROLES].includes(role as never)
  ) {
    return { error: 'Choose a role.' };
  }
  if (password.length < 10) {
    return { error: 'The password must be at least 10 characters.' };
  }

  const isCustomerRole = (CUSTOMER_ROLES as readonly string[]).includes(role);
  if (isCustomerRole && !customerIdRaw) {
    return { error: 'A customer user must be attached to a customer.' };
  }
  if (!isCustomerRole && customerIdRaw) {
    return { error: 'A member of staff belongs to the organisation, not a customer.' };
  }

  const user = await requireAdmin();

  // An admin is not the platform owner (Ch.13 least privilege).
  if (role === 'platform_admin' && user.role !== 'platform_admin') {
    return { error: 'Only a platform administrator can create a platform administrator.' };
  }

  const hash = await bcrypt.hash(password, COST);

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `INSERT INTO users (organisation_id, customer_id, email, email_norm,
                            name, password_hash, role, status, must_change, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', true, $8)`,
        [
          user.organisationId,
          isCustomerRole ? customerIdRaw : null,
          email,
          email,
          name,
          hash,
          role,
          user.userId,
        ]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, detail, outcome)
         VALUES ($1, $2, 'user.created', 'user', $3, 'ok')`,
        [user.organisationId, user.userId, `${email} as ${role}`]
      );
    });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === '23505') {
      // users.email_norm is UNIQUE across the whole table, not per tenant.
      return {
        error: `${email} is already in use. An email address can only belong to one account across all organisations.`,
      };
    }
    if (e.code === '42501') {
      return { error: 'Your role is not permitted to do that.' };
    }
    return { error: 'The user could not be created.' };
  }

  revalidatePath('/app/users');
  return { ok: `${name} created. They will be asked to set a new password at first sign-in.` };
}

/** Change a user's role. */
export async function setUserRole(
  _prev: UserState,
  formData: FormData
): Promise<UserState> {
  const id = String(formData.get('id') ?? '');
  const role = String(formData.get('role') ?? '');
  if (!id || !role) return { error: 'Missing user or role.' };

  const user = await requireAdmin();
  if (role === 'platform_admin' && user.role !== 'platform_admin') {
    return { error: 'Only a platform administrator can promote to platform administrator.' };
  }

  // A customer role must carry a customer; a staff role must not (schema CHECK).
  const row = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT customer_id FROM users WHERE id = $1`,
      [id]
    );
    return rows[0] as { customer_id: string | null } | undefined;
  });
  if (!row) return { error: 'That user could not be found.' };

  const isCustomerRole = (CUSTOMER_ROLES as readonly string[]).includes(role);
  if (isCustomerRole && !row.customer_id) {
    return { error: 'That user has no customer, so they cannot take a customer role. Create a new customer user instead.' };
  }
  if (!isCustomerRole && row.customer_id) {
    return { error: 'That user is attached to a customer, so they cannot take a staff role.' };
  }

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(`UPDATE users SET role = $1 WHERE id = $2`, [role, id]);
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'user.role_changed', 'user', $3, $4, 'ok')`,
        [user.organisationId, user.userId, id, role]
      );
    });
  } catch {
    return { error: 'The role could not be changed.' };
  }

  revalidatePath('/app/users');
  return { ok: 'Role updated.' };
}

/** Suspend or restore an account. Deleting a user is not how someone leaves. */
export async function setUserStatus(
  _prev: UserState,
  formData: FormData
): Promise<UserState> {
  const id = String(formData.get('id') ?? '');
  const status = String(formData.get('status') ?? '');
  if (!id || !['active', 'suspended'].includes(status)) {
    return { error: 'Missing user or status.' };
  }

  const user = await requireAdmin();
  if (id === user.userId && status === 'suspended') {
    return { error: 'You cannot suspend your own account.' };
  }

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(`UPDATE users SET status = $1 WHERE id = $2`, [status, id]);
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'user.status_changed', 'user', $3, $4, 'ok')`,
        [user.organisationId, user.userId, id, status]
      );
    });
    // A suspended user must not keep a live session. Separate role, separate
    // transaction: loler_app cannot write web_sessions at all.
    if (status === 'suspended') await revokeSessions(id);
  } catch {
    return { error: 'The status could not be changed.' };
  }

  revalidatePath('/app/users');
  return { ok: status === 'suspended' ? 'Account suspended and signed out.' : 'Account restored.' };
}

/** Set a new password for someone. Administrator only. */
export async function resetUserPassword(
  _prev: UserState,
  formData: FormData
): Promise<UserState> {
  const id = String(formData.get('id') ?? '');
  const password = String(formData.get('password') ?? '');
  if (!id) return { error: 'Missing user.' };
  if (password.length < 10) {
    return { error: 'The password must be at least 10 characters.' };
  }

  const user = await requireAdmin();
  const hash = await bcrypt.hash(password, COST);

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE users SET password_hash = $1, must_change = true WHERE id = $2`,
        [hash, id]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, outcome)
         VALUES ($1, $2, 'user.password_reset', 'user', $3, 'ok')`,
        [user.organisationId, user.userId, id]
      );
    });
    await revokeSessions(id);
  } catch {
    return { error: 'The password could not be reset.' };
  }

  revalidatePath('/app/users');
  return { ok: 'Password set. Existing sessions were signed out.' };
}
