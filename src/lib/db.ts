import { Pool, type PoolClient } from 'pg';

/**
 * The single connection pool. All queries go through `withTenant`.
 *
 * Spec Ch.13: "Enforce in the database. Use Postgres row-level security with a
 * session variable set per request. Application-level where customer_id = ...
 * clauses are necessary but not sufficient — one forgotten clause in one new
 * endpoint is a cross-tenant data leak, and you will not notice it."
 *
 * So: the application never talks to Postgres as a superuser. It connects as
 * `loler_app`, which is subject to RLS, and every request sets the session
 * variables inside a transaction. Forgetting to set them returns zero rows.
 */

if (!process.env.DATABASE_URL) {
  throw new Error('DATABASE_URL is not set');
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
  idleTimeoutMillis: 30_000,
});

/** The identity a request is acting as. Comes from the verified session cookie. */
export type TenantContext = {
  organisationId: string;
  userId: string;
  role: string;
  customerId: string | null;
};

/**
 * Run a query inside a transaction with the tenant context applied.
 *
 * `SET LOCAL` is scoped to the transaction, so the connection is returned to
 * the pool clean. This is the only exported way to reach the database.
 */
export async function withTenant<T>(
  ctx: TenantContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE loler_app');
    await client.query('SELECT set_config($1, $2, true)', [
      'app.organisation_id',
      ctx.organisationId,
    ]);
    await client.query('SELECT set_config($1, $2, true)', [
      'app.user_id',
      ctx.userId,
    ]);
    await client.query('SELECT set_config($1, $2, true)', ['app.role', ctx.role]);
    await client.query('SELECT set_config($1, $2, true)', [
      'app.customer_id',
      ctx.customerId ?? '',
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Pre-authentication queries only: login lookup, session resolution.
 *
 * Runs as `loler_auth`, a role that can read `users` and `web_sessions` by
 * email/hash but has no access to any tenant data table. It exists so that
 * "find the user by email before we know who they are" does not require
 * opening the tenant tables.
 */
export async function withAuthRole<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE loler_auth');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * The anonymous read surface.
 *
 * Runs as `loler_public`, a role that holds NO privilege on any table. The
 * only thing it may do is EXECUTE the two SECURITY DEFINER functions from
 * migration 004, each of which returns a fixed column list. There is no
 * `app.organisation_id` to set here and nothing that could take one: an
 * anonymous visitor is not in a tenant and must never be.
 *
 * Spec Ch.13: "One asset, resolved by public_token only. Read the status
 * summary. Nothing else, ever."
 */
export async function withPublicRole<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE loler_public');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function closePool(): Promise<void> {
  await pool.end();
}
