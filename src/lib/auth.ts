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
};

/** Internal users can see the whole organisation; customer users only their own. */
export const STAFF_ROLES = ['platform_admin', 'admin', 'examiner'] as const;
export const ADMIN_ROLES = ['platform_admin', 'admin'] as const;

export function isStaff(role: string): boolean {
  return (STAFF_ROLES as readonly string[]).includes(role);
}
export function isAdmin(role: string): boolean {
  return (ADMIN_ROLES as readonly string[]).includes(role);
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
      [hashToken(raw), user.userId, user.organisationId, String(SESSION_DAYS)]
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
    const { rows } = await c.query(
      `SELECT u.id, u.organisation_id, u.customer_id, u.email, u.name, u.role, u.must_change
         FROM web_sessions s
         JOIN users u ON u.id = s.user_id
        WHERE s.token_hash = $1
          AND s.revoked_at IS NULL
          AND s.expires_at > now()
          AND u.status = 'active'`,
      [hashToken(raw)]
    );
    const row = rows[0];
    if (!row) return null;
    return {
      userId: row.id,
      organisationId: row.organisation_id,
      customerId: row.customer_id,
      email: row.email,
      name: row.name,
      role: row.role,
      mustChange: row.must_change === true,
    };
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
