import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { withAuthRole, type TenantContext } from './db';

const SESSION_COOKIE = 'loler_session';
const SESSION_DAYS = 30; // Ch.11: 30-day customer sessions, access is infrequent

export type SessionUser = {
  userId: string;
  organisationId: string;
  customerId: string | null;
  email: string;
  name: string;
  role: string;
  /** true until the user has set a password of their own. */
  mustChange: boolean;

  /**
   * True while an administrator is acting as somebody else.
   *
   * When it is true, `userId` / `name` / `role` / `customerId` / `email` are all
   * the TARGET's — every query and every RLS policy sees the user being acted
   * as, not the administrator. The administrator's own identity is carried in
   * `real*` below, which is what the banner and the switch-back button use.
   */
  actingAs: boolean;
  /** Who is really signed in. Equal to the fields above when not acting. */
  realUserId: string;
  realName: string;
  realEmail: string;
  realRole: string;
};

/**
 * What a session resolves to before the act-as check is applied.
 *
 * Kept private: nothing outside this file should ever assemble a SessionUser by
 * hand, because the act-as re-check is the thing that makes impersonation safe
 * and it must not be possible to skip it.
 */
type SessionRow = {
  real_id: string;
  real_organisation_id: string;
  real_customer_id: string | null;
  real_email: string;
  real_name: string;
  real_role: string;
  real_must_change: boolean;
  acting_as_user_id: string | null;
  target_id: string | null;
  target_customer_id: string | null;
  target_email: string | null;
  target_name: string | null;
  target_role: string | null;
  target_status: string | null;
  target_organisation_id: string | null;
};

/**
 * Apply the act-as flag, re-checking it every time.
 *
 * Three things must all still be true or the impersonation is ignored and the
 * session falls back to the real administrator:
 *
 *   1. the REAL account is still an administrator. A role can be changed while
 *      a session is open; a demoted administrator must not keep a borrowed
 *      identity.
 *   2. the target still exists, is active, and is in the same organisation.
 *      There is no cross-tenant acting-as, ever.
 *   3. the target is not the administrator's own row (a self-switch is a no-op).
 *
 * Falling back rather than throwing is deliberate: the session is still valid,
 * the person is still signed in as themselves, and the surprise is small.
 * Throwing would sign an administrator out mid-task for a reason that has
 * nothing to do with them.
 */
function applyActingAs(row: SessionRow): SessionUser {
  const real: SessionUser = {
    userId: row.real_id,
    organisationId: row.real_organisation_id,
    customerId: row.real_customer_id,
    email: row.real_email,
    name: row.real_name,
    role: row.real_role,
    mustChange: row.real_must_change,
    actingAs: false,
    realUserId: row.real_id,
    realName: row.real_name,
    realEmail: row.real_email,
    realRole: row.real_role,
  };

  const canAct = isAdmin(row.real_role);
  const valid =
    canAct &&
    row.acting_as_user_id !== null &&
    row.target_id !== null &&
    row.target_role !== null &&
    row.target_status === 'active' &&
    row.target_organisation_id === row.real_organisation_id &&
    row.target_id !== row.real_id;

  if (!valid) return real;

  return {
    // the effective identity is the target's
    userId: row.target_id as string,
    organisationId: row.real_organisation_id,
    customerId: row.target_customer_id,
    email: row.target_email as string,
    name: row.target_name as string,
    role: row.target_role as string,
    // The must-change gate exists so a shared password cannot be used to read
    // statutory records. An administrator acting as somebody is already
    // authorised, and bouncing them to "set a new password" for a colleague
    // would be nonsense — and would let them change that colleague's password.
    mustChange: false,
    actingAs: true,
    realUserId: row.real_id,
    realName: row.real_name,
    realEmail: row.real_email,
    realRole: row.real_role,
  };
}

/** Internal users can see the whole organisation; customer users only their own. */
export const STAFF_ROLES = ['platform_admin', 'admin', 'examiner'] as const;
export const ADMIN_ROLES = ['platform_admin', 'admin'] as const;

export function isStaff(role: string): boolean {
  return (STAFF_ROLES as readonly string[]).includes(role);
}
export function isAdmin(role: string): boolean {
  return (ADMIN_ROLES as readonly string[]).includes(role);
}

/**
 * Who may create a customer.
 *
 * Migration 019 made this every staff role: an examiner standing in front of a
 * machine that is not on the register yet has to be able to put the customer it
 * belongs to on the register as well. Changing or deleting one is still
 * administrator-only — other people's assets and certificates point at a
 * customer record, so it is not the same kind of act as creating one.
 *
 * Named separately from isAdmin because the two have come apart: this is not
 * "is an administrator", it is "may add a customer row", and the policy in the
 * database is the real control. This only decides what the screen offers.
 */
export function canCreateCustomers(role: string): boolean {
  return isStaff(role);
}

/** hash the opaque session token — the raw value is never stored (Ch.19) */
function hashToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * Look up a user for sign-in.
 *
 * Returns null for both "no such user" and "wrong password" — the caller shows
 * one message either way, so the endpoint is not an account-enumeration oracle.
 * The bcrypt compare runs against a dummy hash when the user is missing so the
 * timing is comparable.
 */
const DUMMY_HASH = '$2b$12$abcdefghijklmnopqrstuvABCDEFGHIJKLMNOPQRSTUVWXYZ012345';

export async function authenticate(
  email: string,
  password: string
): Promise<SessionUser | null> {
  return await withAuthRole(async (c) => {
    const { rows } = await c.query(
      `SELECT id, organisation_id, customer_id, email, name, role, password_hash, status, must_change
         FROM users WHERE email_norm = $1`,
      [email.trim().toLowerCase()]
    );
    const row = rows[0];
    const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok || row.status !== 'active') return null;
    return {
      userId: row.id,
      organisationId: row.organisation_id,
      customerId: row.customer_id,
      email: row.email,
      name: row.name,
      role: row.role,
      mustChange: row.must_change === true,
      // A fresh sign-in is never an impersonation: the act-as flag lives on the
      // session row, and this creates a new one.
      actingAs: false,
      realUserId: row.id,
      realName: row.name,
      realEmail: row.email,
      realRole: row.role,
    };
  });
}

/** Mint a session and set the cookie. */
export async function createSession(user: SessionUser): Promise<void> {
  const raw = randomBytes(32).toString('base64url');
  await withAuthRole(async (c) => {
    await c.query(
      `INSERT INTO web_sessions (token_hash, user_id, organisation_id, expires_at)
       VALUES ($1, $2, $3, now() + ($4 || ' days')::interval)`,
      // realUserId, not userId: the session belongs to the person who signed in.
      [hashToken(raw), user.realUserId, user.organisationId, String(SESSION_DAYS)]
    );
  });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, raw, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: SESSION_DAYS * 24 * 3600,
  });
}

/** Resolve the cookie to a session user, or null. */
export async function getSession(): Promise<SessionUser | null> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (!raw) return null;

  return await withAuthRole(async (c) => {
    // Both identities in one query. The LEFT JOIN is what makes the act-as
    // check cheap: a session with no impersonation returns NULLs for every
    // target column, and applyActingAs() sees `acting_as_user_id IS NULL` and
    // returns the real user untouched.
    const { rows } = await c.query(
      `SELECT u.id                     AS real_id,
              u.organisation_id        AS real_organisation_id,
              u.customer_id            AS real_customer_id,
              u.email                  AS real_email,
              u.name                   AS real_name,
              u.role                   AS real_role,
              u.must_change            AS real_must_change,
              s.acting_as_user_id,
              t.id                     AS target_id,
              t.customer_id            AS target_customer_id,
              t.email                  AS target_email,
              t.name                   AS target_name,
              t.role                   AS target_role,
              t.status                 AS target_status,
              t.organisation_id        AS target_organisation_id
         FROM web_sessions s
         JOIN users u ON u.id = s.user_id
         LEFT JOIN users t ON t.id = s.acting_as_user_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > now()
          AND u.status = 'active'`,
      [hashToken(raw)]
    );
    const row = rows[0];
    if (!row) return null;
    return applyActingAs(row as SessionRow);
  });
}

/**
 * Start acting as another user. Administrator only.
 *
 * The flag goes on the session row, so it is revoked by the same stroke as the
 * session. It is deliberately NOT a cookie: a signed cookie needs a secret
 * (APP_SECRET is not set in production) and would still have to be re-checked
 * against the database on every request, which is where the real work is.
 *
 * The caller passes the target; every rule is checked here AND in the database
 * on the next request, because a page that is not re-checked is a hole.
 */
export async function startActingAs(targetUserId: string): Promise<
  { ok: true; name: string } | { ok: false; reason: string }
> {
  const user = await getSession();
  if (!user) return { ok: false, reason: 'not_signed_in' };

  // Only the real administrator may start this, not a borrowed identity.
  if (!isAdmin(user.realRole)) {
    return { ok: false, reason: 'not_an_administrator' };
  }
  if (user.actingAs) {
    return { ok: false, reason: 'already_acting_as_someone' };
  }
  if (targetUserId === user.realUserId) {
    return { ok: false, reason: 'that_is_you' };
  }

  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (!raw) return { ok: false, reason: 'not_signed_in' };

  return await withAuthRole(async (c) => {
    // The target must be in the same organisation and active. No cross-tenant
    // acting-as, ever: the session's organisation does not change, so a target
    // from another tenant would produce a session that fails its own RLS.
    const { rows } = await c.query(
      `SELECT t.id, t.name, t.status, t.organisation_id
         FROM users t
        WHERE t.id = $1`,
      [targetUserId]
    );
    const t = rows[0];
    if (!t) return { ok: false, reason: 'no_such_user' };
    if (t.organisation_id !== user.organisationId) {
      return { ok: false, reason: 'different_organisation' };
    }
    if (t.status !== 'active') {
      return { ok: false, reason: 'that_account_is_not_active' };
    }

    await c.query(
      `UPDATE web_sessions SET acting_as_user_id = $1 WHERE token_hash = $2`,
      [targetUserId, hashToken(raw)]
    );
    return { ok: true, name: t.name as string };
  });
}

/** Stop acting as somebody else and return to your own account. */
export async function stopActingAs(): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (!raw) return;
  await withAuthRole(async (c) => {
    await c.query(
      `UPDATE web_sessions SET acting_as_user_id = NULL WHERE token_hash = $1`,
      [hashToken(raw)]
    );
  });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const raw = jar.get(SESSION_COOKIE)?.value;
  if (raw) {
    await withAuthRole(async (c) => {
      await c.query(
        `UPDATE web_sessions SET revoked_at = now() WHERE token_hash = $1`,
        [hashToken(raw)]
      );
    });
  }
  jar.delete(SESSION_COOKIE);
}

/** The RLS context for the current user. Throws if not signed in. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) redirect('/login');

  // A user created by an administrator gets a password handed over in person
  // and `must_change = true`. Until they have set one of their own there is
  // nowhere else they can go — the statutory records are not readable on a
  // shared password.
  if (user.mustChange) redirect('/account/password');

  return user;
}

/**
 * The same, but without the must-change gate.
 *
 * Only /account/password uses this. It has to: the gate redirects there, so a
 * gated call from that page would redirect to itself forever.
 */
export async function requireUserForPasswordChange(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) redirect('/login');
  return user;
}

export async function requireStaff(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isStaff(user.role)) redirect('/portal');
  return user;
}

export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isAdmin(user.role)) redirect('/app');
  return user;
}

export function tenantOf(user: SessionUser): TenantContext {
  return {
    organisationId: user.organisationId,
    userId: user.userId,
    role: user.role,
    customerId: user.customerId,
  };
}
