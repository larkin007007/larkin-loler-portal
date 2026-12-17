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

/**
 * Designate (or un-designate) a member of staff as a certificate signatory.
 *
 * This is the name that will print in the "Approved by" field of a report of
 * thorough examination. It is a designation, not a role: it grants no
 * permission to approve anything, and an administrator still presses Approve.
 * What it does is make the printed name a deliberate decision by the
 * organisation rather than whoever happened to be at a keyboard.
 *
 * The database holds the real rules (migration 010):
 *   - signatory_must_be_staff  — a customer user can never be a signatory
 *   - users_self_service_only  — nobody can award it to themselves
 *   - a suspended account loses it automatically
 * The checks here only turn a 42501/23514 into a readable sentence.
 */
export async function setUserSignatory(
  _prev: UserState,
  formData: FormData
): Promise<UserState> {
  const id = String(formData.get('id') ?? '');
  const on = String(formData.get('on') ?? '') === 'true';
  if (!id) return { error: 'Missing user.' };

  const user = await requireAdmin();
  if (on && id === user.userId) {
    return {
      error: 'Another administrator has to make this designation — you cannot make yourself a signatory.',
    };
  }

  // Give a readable message for the staff-only rule before the CHECK throws.
  const row = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT role, status, name, can_sign_certificates FROM users WHERE id = $1`,
      [id]
    );
    return rows[0] as
      | { role: string; status: string; name: string; can_sign_certificates: boolean }
      | undefined;
  });
  if (!row) return { error: 'That user could not be found.' };
  if (on && (CUSTOMER_ROLES as readonly string[]).includes(row.role)) {
    return { error: 'A customer user cannot be a certificate signatory — the signatory must be a member of staff.' };
  }
  if (on && row.status !== 'active') {
    return { error: 'Only an active account can be a certificate signatory.' };
  }

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE users SET can_sign_certificates = $1 WHERE id = $2`,
        [on, id]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, $3, 'user', $4, $5, 'ok')`,
        [
          user.organisationId,
          user.userId,
          on ? 'user.signatory_granted' : 'user.signatory_revoked',
          id,
          row.name,
        ]
      );
    });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e.code === '42501') {
      return { error: 'Your role is not permitted to do that.' };
    }
    if (e.code === '23514') {
      return { error: 'A customer user cannot be a certificate signatory.' };
    }
    return { error: 'The designation could not be changed.' };
  }

  revalidatePath('/app/users');
  return {
    ok: on
      ? `${row.name} may now be named as the approving signatory on a certificate.`
      : `${row.name} is no longer a certificate signatory.`,
  };
}

/**
 * Remove a user, and free their email address.
 *
 * Asked for by Larkin, 17 Dec 2026: "allow admin to remove users completely but
 * keep their name on the history records.. as we can only use email address
 * once - i need to release chris@larkineng.com".
 *
 * Two outcomes, and the database decides which by counting references:
 *
 *   no history   -> DELETE the row. Nothing points at it, nothing is lost, and
 *                   the address is free because the row is gone.
 *   has history  -> TOMBSTONE. The row stays (inspections.examiner_id is
 *                   ON DELETE RESTRICT, and audit_events / documents /
 *                   inspection_reviews are ON DELETE SET NULL — a hard delete
 *                   would BLANK the name on every record, the opposite of the
 *                   ask). status becomes 'removed', email is left as it was so
 *                   history still reads correctly, and email_norm is rewritten
 *                   to a tombstone value that frees the real address.
 *
 * The caller does not have to choose. It is reported back which happened.
 */
export async function removeUser(
  _prev: UserState,
  formData: FormData
): Promise<UserState> {
  const id = String(formData.get('id') ?? '');
  if (!id) return { error: 'Missing user.' };

  const user = await requireAdmin();
  if (id === user.userId) {
    return { error: 'You cannot remove your own account.' };
  }

  // Read the target and count its references in one transaction.
  const info = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT id, name, email, role, status FROM users WHERE id = $1`,
      [id]
    );
    const target = rows[0] as
      | { id: string; name: string; email: string; role: string; status: string }
      | undefined;
    if (!target) return null;

    const refs = await c.query(
      `SELECT examinations, approvals, documents, labels_printed,
              audit_entries, accounts_created
         FROM user_history_refs($1)`,
      [id]
    );
    const r = refs.rows[0] as Record<string, string | number>;
    const total =
      Number(r.examinations ?? 0) +
      Number(r.approvals ?? 0) +
      Number(r.documents ?? 0) +
      Number(r.labels_printed ?? 0) +
      Number(r.audit_entries ?? 0) +
      Number(r.accounts_created ?? 0);

    return { target, total };
  });

  if (!info) return { error: 'That user could not be found.' };

  if (info.target.role === 'platform_admin' && user.role !== 'platform_admin') {
    return {
      error: 'Only a platform administrator can remove a platform administrator.',
    };
  }

  try {
    if (info.total === 0) {
      // ---- nothing points at this person: delete the row outright ---------
      await withTenant(tenantOf(user), async (c) => {
        await c.query(`DELETE FROM users WHERE id = $1`, [id]);
        await c.query(
          `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                     entity_type, entity_id, detail, outcome)
           VALUES ($1, $2, 'user.deleted', 'user', $3, $4, 'ok')`,
          [
            user.organisationId,
            user.userId,
            id,
            `${info.target.name} <${info.target.email}> removed; the address is free again`,
          ]
        );
      });
      await revokeSessions(id);
      revalidatePath('/app/users');
      return {
        ok: `${info.target.name} was removed and ${info.target.email} is free to use again.`,
      };
    }

    // ---- they have history: keep the row, free the address, blank nothing --
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE users
            SET status = 'removed',
                email_norm = 'removed:' || id::text || ':' || email_norm,
                removed_at = now(),
                removed_by = $2,
                can_sign_certificates = false
          WHERE id = $1`,
        [id, user.userId]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, detail, outcome)
         VALUES ($1, $2, 'user.removed', 'user', $3, $4, 'ok')`,
        [
          user.organisationId,
          user.userId,
          id,
          `${info.target.name} <${info.target.email}> removed from the user list; ` +
            `name kept on ${info.total} record(s), address freed`,
        ]
      );
    });
    await revokeSessions(id);
    revalidatePath('/app/users');
    return {
      ok: `${info.target.name} was removed and ${info.target.email} is free to use again. Their name is kept on the ${info.total} record(s) that point at them.`,
    };
  } catch (err) {
    const e = err as { code?: string };
    if (e.code === '42501') {
      return { error: 'Your role is not permitted to remove that user.' };
    }
    return { error: 'The user could not be removed.' };
  }
}
