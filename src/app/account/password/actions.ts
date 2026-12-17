'use server';

import { redirect } from 'next/navigation';
import { cookies } from 'next/headers';
import { createHash } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { requireUserForPasswordChange, tenantOf, isStaff } from '@/lib/auth';
import { withTenant, withAuthRole } from '@/lib/db';

export type PasswordState = { error?: string };

const COST = 12; // same as the seed, the login path and the admin reset

/**
 * Change your own password.
 *
 * Three rules, all of them real:
 *   - the current password must be given, so a borrowed session cannot be
 *     turned into permanent access;
 *   - the new password must be at least 10 characters;
 *   - every other session for this user is revoked afterwards, because a
 *     password change is how someone responds to a password they think is
 *     compromised (Ch.19).
 *
 * The database agrees independently: migration 009's
 * `users_guard_privileged_columns` trigger allows a non-admin to change only
 * their own `password_hash`, and refuses anyone else's.
 */
export async function changePassword(
  _prev: PasswordState,
  formData: FormData
): Promise<PasswordState> {
  const current = String(formData.get('current') ?? '');
  const next = String(formData.get('next') ?? '');
  const confirm = String(formData.get('confirm') ?? '');

  if (!current || !next) {
    return { error: 'Enter your current password and your new password.' };
  }
  if (next.length < 10) {
    return { error: 'The new password must be at least 10 characters.' };
  }
  if (next !== confirm) {
    return { error: 'The two new passwords do not match.' };
  }
  if (next === current) {
    return { error: 'The new password must be different from the current one.' };
  }

  const user = await requireUserForPasswordChange();

  // While acting as somebody, the password page is out of bounds.
  //
  // "Full control as that user" means everything they can do. Changing their
  // password is not something they can do to themselves without knowing the
  // old one, and an administrator who could set it would be able to take the
  // account over permanently and lock its owner out. An administrator already
  // has `resetUserPassword` on the Users screen for the legitimate case, and
  // that is recorded as an administrator's own act, in their own name. Doing it
  // through a borrowed identity would only hide who did it.
  if (user.actingAs) {
    return {
      error:
        'You are acting as another user. Switch back to your own account to change your password — a user’s password is not something an administrator changes while signed in as them.',
    };
  }

  // Verify the current password against the stored hash.
  const stored = await withAuthRole(async (c) => {
    const { rows } = await c.query(
      `SELECT password_hash FROM users WHERE id = $1`,
      [user.userId]
    );
    return (rows[0]?.password_hash as string | undefined) ?? null;
  });

  if (!stored) return { error: 'Your account could not be found.' };

  const ok = await bcrypt.compare(current, stored);
  if (!ok) return { error: 'Your current password is not correct.' };

  const hash = await bcrypt.hash(next, COST);

  try {
    await withTenant(tenantOf(user), async (c) => {
      await c.query(
        `UPDATE users SET password_hash = $1, must_change = false WHERE id = $2`,
        [hash, user.userId]
      );
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action,
                                   entity_type, entity_id, outcome)
         VALUES ($1, $2, 'user.password_changed', 'user', $3, 'ok')`,
        [user.organisationId, user.userId, user.userId]
      );
    });
  } catch {
    return { error: 'Your password could not be changed.' };
  }

  // Sign out every other session. This one is kept: the user has just proved
  // who they are, and being logged out of the page you are looking at is a
  // worse experience than it is a control.
  const jar = await cookies();
  const raw = jar.get('loler_session')?.value;
  if (raw) {
    const mine = createHash('sha256').update(raw).digest('hex');
    await withAuthRole(async (c) => {
      await c.query(
        `UPDATE web_sessions SET revoked_at = now()
          WHERE user_id = $1 AND revoked_at IS NULL AND token_hash <> $2`,
        [user.userId, mine]
      );
    }).catch(() => {});
  }

  redirect(isStaff(user.role) ? '/app' : '/portal');
}
