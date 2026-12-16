import { NextResponse } from 'next/server';
import { getSession, isAdmin } from '@/lib/auth';
import {
  objectStore,
  storageIsEphemeral,
  certificateStorageIsDurable,
  storageConfigProblems,
  storageBucketProbe,
} from '@/lib/storage';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Storage self-test — administrator only.
 *
 * The upload and approve actions can only report "it did not work": an S3
 * error names the bucket, the key and the account endpoint, and that must not
 * be on a page. This endpoint exists so a failure can be diagnosed in one
 * request, from a signed-in browser, without reading a log or waiting for the
 * next attempt.
 *
 * It does the same three things a certificate issue does, on a throwaway key:
 * put, read back, delete. Every step reports the driver's own error *code*
 * (e.g. `SignatureDoesNotMatch`, `NoSuchBucket`, `AccessDenied`) — the code is
 * a fixed vocabulary, not a message, so it leaks nothing sensitive.
 *
 * POST, not GET: it writes an object. A GET should never mutate anything.
 */
export async function POST() {
  const user = await getSession();

  if (!user) {
    return NextResponse.json({ error: 'not_authenticated' }, { status: 401 });
  }

  // Admin only, and 404 rather than 403 for anyone else — same rule the
  // download routes apply: do not confirm that an endpoint exists.
  if (!isAdmin(user.role)) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }

  const config = {
    driver: storageIsEphemeral() ? 'local' : 's3',
    durable_on_this_host: certificateStorageIsDurable(),
    missing_settings: storageConfigProblems(),
    // Admin-only endpoint, so naming the bucket is safe and it is the fastest
    // way to catch a typo: a token scoped to one bucket answers 403 for any
    // other name, which reads as a permissions error but is a spelling error.
    bucket: (process.env.S3_BUCKET ?? '').trim() || '(unset)',
    endpoint_host: (() => {
      try {
        return new URL((process.env.S3_ENDPOINT ?? '').trim()).host;
      } catch {
        return '(invalid or unset)';
      }
    })(),
    key_id_tail: (process.env.S3_ACCESS_KEY_ID ?? '').trim().slice(-4) || '(unset)',
  };

  const started = Date.now();
  const key = `_healthcheck/${user.organisationId}/probe-${started}.txt`;
  const payload = new TextEncoder().encode(`loler storage probe ${started}\n`);

  const store = objectStore();
  const steps: Record<string, string> = {};

  // 0. can the credentials see the bucket at all? This separates "wrong bucket
  //    name" from "token has no write permission" — a 403 on the put cannot.
  const probe = await storageBucketProbe();
  steps.bucket = probe.code;

  // 1. put
  try {
    await store.finalise(key, payload);
    steps.put = 'ok';
  } catch (err) {
    steps.put = describe(err);
    return NextResponse.json(
      { ok: false, failed_at: 'put', steps, config },
      { status: 502, headers: { 'cache-control': 'no-store' } }
    );
  }

  // 2. read back and compare — a put that is not readable is not a store
  try {
    const back = await store.read(key);
    const same =
      back.length === payload.length && back.every((b, i) => b === payload[i]);
    steps.read = same ? 'ok' : 'mismatch';
    if (!same) {
      await store.discard(key).catch(() => {});
      return NextResponse.json(
        { ok: false, failed_at: 'read', steps, config },
        { status: 500, headers: { 'cache-control': 'no-store' } }
      );
    }
  } catch (err) {
    steps.read = describe(err);
    return NextResponse.json(
      { ok: false, failed_at: 'read', steps, config },
      { status: 502, headers: { 'cache-control': 'no-store' } }
    );
  }

  // 3. delete — leave nothing behind
  try {
    await store.discard(key);
    steps.delete = 'ok';
  } catch (err) {
    steps.delete = describe(err);
  }

  return NextResponse.json(
    { ok: true, steps, config, took_ms: Date.now() - started },
    { headers: { 'cache-control': 'no-store' } }
  );
}

/** The error's code, never its message. */
function describe(err: unknown): string {
  const e = err as {
    Code?: string;
    code?: string;
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  const code = e?.Code ?? e?.code ?? e?.name ?? 'unknown';
  const status = e?.$metadata?.httpStatusCode;
  return status ? `${code} (HTTP ${status})` : String(code);
}
