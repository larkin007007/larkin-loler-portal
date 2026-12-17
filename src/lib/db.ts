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

/**
 * The pool is created on first use, not at module load.
 *
 * `next build` evaluates every route module to collect page data, and a
 * module-level `throw` when DATABASE_URL is missing makes the BUILD fail — with
 * an error that names a page, not the missing variable, so it reads like a code
 * fault. It also runs the build on a machine that has no business holding a
 * database credential.
 *
 * Building a page needs no database connection. Serving one does. So the
 * failure is deferred to the first query, where the message can say what is
 * actually wrong.
 */
let pool: Pool | null = null;

/**
 * `sslmode=require` means "encrypt, do not verify the certificate" to libpq,
 * which is what Supabase's connection strings assume and what psql does.
 *
 * `pg` 8.13 does not: since pg-connection-string 2.14 it treats `require`
 * exactly like `verify-full`. Supabase's chain ends in a self-signed root that
 * Node does not trust, so every connection fails with
 *
 *     ERROR: self-signed certificate in certificate chain
 *
 * which surfaces as a 500 on every page that touches the database, and reads
 * like a bad password or a wrong host rather than a TLS setting.
 *
 * `uselibpqcompat=true` restores the libpq meaning. pg prints that advice in
 * its own warning text. Adding it here means the URL Supabase documents works
 * unchanged, instead of every environment needing a hand-edited query string.
 */
function libpqCompat(connectionString: string): string {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    // Not a URL — hand it to the driver and let it produce its own error.
    return connectionString;
  }
  const mode = url.searchParams.get('sslmode');
  if (mode === 'require' && !url.searchParams.has('uselibpqcompat')) {
    url.searchParams.set('uselibpqcompat', 'true');
  }
  return url.toString();
}

function getPool(): Pool {
  if (pool) return pool;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      'DATABASE_URL is not set. The application can build without it but cannot ' +
        'serve a request: set it in the hosting platform environment panel ' +
        '(see README-DEPLOY.md §3). It must be the pooler string as ' +
        'loler_connector.<project-ref>, never the postgres role.'
    );
  }

  // On Vercel each serverless instance keeps its own pool, and the number of
  // warm instances is not something you control. Supabase's own guidance is
  // explicit: "Set the pool to 1 connection. The client is shared by every
  // invocation on that warm instance, so this caps the instance, not the
  // request." Locally a handful is fine and faster.
  const poolMax = Number(process.env.DB_POOL_MAX ?? '') || 10;

  pool = new Pool({
    connectionString: libpqCompat(connectionString),
    max: poolMax,
    idleTimeoutMillis: 30_000,
    // Serverless runtimes freeze between requests, leaving pooled sockets
    // stale. Without a connect timeout those surface as queries that hang
    // until the function execution limit.
    connectionTimeoutMillis: 10_000,
    // A statement that never returns must not hold a connection for ever.
    statement_timeout: 15_000,
    query_timeout: 15_000,
  });

  /**
   * A hosted Postgres closes idle connections; a pooled socket that was closed
   * server-side throws on next use. Swallow the error rather than crashing the
   * process — the pool replaces the connection on the next checkout.
   */
  pool.on('error', (err) => {
    if (kDebug(process.env)) {
      // eslint-disable-next-line no-console
      console.error('[db] idle client error:', err.message);
    }
  });

  return pool;
}

function kDebug(env: NodeJS.ProcessEnv): boolean {
  return env.NODE_ENV !== 'production';
}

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
  const client = await getPool().connect();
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
 * Run an async generator inside the tenant transaction.
 *
 * withTenant() cannot be used for a streamed response: it awaits its callback
 * and COMMITs before returning, so a generator handed back from it would be
 * consumed after the transaction had closed and the SET LOCAL context had gone
 * with it. Every batch after the first would run under no tenant at all.
 *
 * So the transaction is held open by the caller, which drives the generator and
 * then calls release(). The consumer MUST call release() in a finally — including
 * when the client disconnects mid-stream, or the connection leaks back to the
 * pool still inside an open transaction.
 */
export async function openTenantStream<T>(
  ctx: TenantContext,
  produce: (client: PoolClient) => AsyncGenerator<T>
): Promise<{ stream: AsyncGenerator<T>; release: () => Promise<void> }> {
  const client = await getPool().connect();
  const release = async (): Promise<void> => {
    // ROLLBACK, not COMMIT: nothing here writes anything, and a rollback is the
    // safe outcome if the consumer vanished halfway through.
    await client.query('ROLLBACK').catch(() => {});
    client.release();
  };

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
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    throw err;
  }

  return { stream: produce(client), release };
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
  const client = await getPool().connect();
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
  const client = await getPool().connect();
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
  // `pool` may be null: nothing has queried, so no pool was ever created.
  if (pool) await pool.end();
  pool = null;
}

/**
 * Run as the platform administrator, with the session's role set to
 * `platform_admin`.
 *
 * This is NOT the ordinary path and it is not a permission that can be granted
 * to an `admin`. The two functions it is used for — wipe_preview and
 * wipe_organisation (migration 011) — are SECURITY DEFINER and re-read the
 * actor's users row themselves, so a forged app.role achieves nothing:
 * `assert_platform_admin()` asks the database who you really are.
 *
 * `SET LOCAL ROLE loler_app` is still applied. The application never talks to
 * Postgres as anything that bypasses RLS; the wipe reaches across tenants only
 * through those two functions, which is the point — the exception is one named
 * function, not a widened role.
 */
export async function withPlatformAdmin<T>(
  ctx: TenantContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  return await withTenant({ ...ctx, role: 'platform_admin' }, fn);
}
