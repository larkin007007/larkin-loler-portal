import { NextResponse } from 'next/server';

/**
 * Deployment health probe — does this instance reach its database?
 *
 * Ch.20 asks for observability that answers "is it working?" without a login.
 * The specific reason this exists: a 500 from /a/<token> looks identical
 * whether the cause is a wrong host, a wrong password, a TLS setting, or a
 * missing grant — and Next.js hides the message in production, so the only
 * way to tell was to guess and redeploy. This says which.
 *
 * It reveals nothing: no host, no user, no password, no version. Only whether
 * the connection works and, if not, which class of failure it is.
 *
 * GET /api/health -> { ok, db, reason? }
 */
export const dynamic = 'force-dynamic';

type Reason =
  | 'not_configured'
  | 'dns'            // host does not resolve, or the pooler says "tenant/user not found"
  | 'auth'           // wrong password / role
  | 'tls'            // certificate verification
  | 'refused'        // nothing listening, or connect timeout
  | 'permission'     // connected, but the role may not read what the app reads
  | 'other';

/** Map a driver error to one of a fixed set of classes. Never echoes the message. */
function classify(err: unknown): Reason {
  const e = err as { code?: string; message?: string };
  const code = (e?.code ?? '').toString().toUpperCase();
  const msg = (e?.message ?? '').toString();

  if (/DATABASE_URL is not set/i.test(msg)) return 'not_configured';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return 'dns';
  if (/tenant\/user .* not found/i.test(msg)) return 'dns';
  if (code === '28P01' || code === '28000') return 'auth';
  if (code === '42501') return 'permission';
  if (
    /self-signed|certificate|SELF_SIGNED|DEPTH_ZERO|UNABLE_TO_VERIFY/i.test(msg) ||
    code.startsWith('ERR_TLS') ||
    code === 'DEPTH_ZERO_SELF_SIGNED_CERT'
  ) {
    return 'tls';
  }
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'EHOSTUNREACH') {
    return 'refused';
  }
  return 'other';
}

export async function GET() {
  let reason: Reason | undefined;

  try {
    // Imported dynamically so that a missing DATABASE_URL (which the pool now
    // reports lazily) lands in the catch below instead of failing the module.
    const { withAuthRole } = await import('@/lib/db');
    await withAuthRole(async (c) => {
      await c.query('SELECT 1');
    });
  } catch (err) {
    reason = classify(err);
  }

  const ok = reason === undefined;
  return NextResponse.json(
    ok ? { ok: true, db: 'reachable' } : { ok: false, db: 'unreachable', reason },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } }
  );
}
