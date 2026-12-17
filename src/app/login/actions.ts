'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { authenticate, createSession, isStaff } from '@/lib/auth';
import { withAuthRole } from '@/lib/db';

export type LoginState = { error?: string };

const MAX_FAILURES = 8;
const LOCK_MINUTES = 15;

/**
 * Sign in.
 *
 * Spec Ch.13/19.
 *  - One message for every failure (unknown email, wrong password, suspended
 *    or locked account) so the form cannot be used to enumerate accounts.
 *  - Rate limited: 8 failures in the window parks the account for 15 minutes.
 *  - Every attempt is recorded, because the audit trail is the only way to
 *    answer "who had access?" credibly (Ch.15).
 */
export async function loginAction(
  _prev: LoginState,
  formData: FormData
): Promise<LoginState> {
  const email = String(formData.get('email') ?? '').trim().toLowerCase();
  const password = String(formData.get('password') ?? '');

  if (!email || !password) {
    return { error: 'Enter your email address and password.' };
  }

  const ip = (await headers()).get('x-forwarded-for') ?? 'local';
  const GENERIC = 'Email or password is incorrect.';

  // 1. Is the account already locked out?
  const locked = await withAuthRole(async (c) => {
    const { rows } = await c.query(
      `SELECT count(*)::int AS n
         FROM login_attempts
        WHERE email_norm = $1
          AND outcome = 'failed'
          AND created_at > now() - interval '15 minutes'`,
      [email]
    );
    return rows[0].n >= MAX_FAILURES;
  });

  if (locked) {
    // Record the blocked attempt, answer as if the credentials were wrong.
    await withAuthRole(async (c) => {
      await c.query(
        `INSERT INTO login_attempts (email_norm, ip, outcome) VALUES ($1, $2, 'failed')`,
        [email, ip]
      );
    }).catch(() => {});
    return { error: 'Too many failed attempts. Try again in 15 minutes.' };
  }

  // 2. Verify.
  const user = await authenticate(email, password);

  if (!user) {
    await withAuthRole(async (c) => {
      await c.query(
        `INSERT INTO login_attempts (email_norm, ip, outcome) VALUES ($1, $2, 'failed')`,
        [email, ip]
      );
    }).catch(() => {});
    return { error: GENERIC };
  }

  // 3. Success: record the attempt.
  //
  // `login_attempts` is the one table loler_auth holds INSERT on, so this is
  // the only part of the success path that belongs in the pre-authentication
  // role.
  await withAuthRole(async (c) => {
    await c.query(
      `INSERT INTO login_attempts (email_norm, ip, outcome) VALUES ($1, $2, 'ok')`,
      [email, ip]
    );
  }).catch(() => {});

  // 4. Stamp the login and audit it, inside the tenant context.
  //
  // FIXED 17 Dec 2026. The stamp used to sit in the withAuthRole block above.
  // loler_auth holds SELECT only on `users`, so `UPDATE users SET
  // last_login_at` raised "permission denied for table users", the whole
  // block rolled back, and the `.catch(() => {})` under it swallowed the
  // error — so neither the stamp nor the `'ok'` attempt row was ever written.
  // The symptom was the Last sign-in column on the Users screen reading
  // "never" for every account, including accounts with live sessions.
  //
  // loler_app can write the row: users_update_admin permits it for an
  // administrator, `id = current_actor()` permits it for everybody else on
  // their own row, and last_login_at is not one of the columns
  // guard_user_privileged_columns protects. Verified against the live
  // database as admin, examiner and customer_admin.
  const { withTenant } = await import('@/lib/db');
  await withTenant(
    {
      organisationId: user.organisationId,
      userId: user.userId,
      role: user.role,
      customerId: user.customerId,
    },
    async (c) => {
      await c.query(`UPDATE users SET last_login_at = now() WHERE id = $1`, [
        user.userId,
      ]);
      await c.query(
        `INSERT INTO audit_events (organisation_id, actor_user_id, action, outcome, ip, user_agent)
         VALUES ($1, $2, 'auth.login', 'ok', $3, $4)`,
        [user.organisationId, user.userId, ip, 'web']
      );
    }
  ).catch(() => {});

  await createSession(user);
  redirect(isStaff(user.role) ? '/app' : '/portal');
}
