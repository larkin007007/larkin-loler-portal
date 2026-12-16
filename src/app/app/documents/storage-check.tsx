'use client';

import { useState } from 'react';

/**
 * "Test storage" — an administrator's one-click check that the object store
 * really works.
 *
 * This exists because the two places that write bytes (upload a document,
 * approve an examination) can only say "it did not work": the driver's own
 * error names the bucket and the endpoint and must never reach a page. Without
 * this, diagnosing a misconfigured bucket means reading a function log.
 *
 * It calls POST /api/storage-check, which does a put, a read-back and a
 * delete on a throwaway key and reports the driver's error *code* — a fixed
 * word like `SignatureDoesNotMatch`, which tells you which of the six settings
 * is wrong without leaking anything.
 */
type Result =
  | { ok: true; steps: Record<string, string>; took_ms: number; config: Config }
  | { ok: false; failed_at: string; steps: Record<string, string>; config: Config }
  | { error: string };

type Config = {
  driver: string;
  durable_on_this_host: boolean;
  missing_settings: string[];
  bucket: string;
  endpoint_host: string;
  key_id_tail: string;
};

/** Turn the driver's error code into something a human can act on. */
function advice(code: string, bucketStep?: string): string {
  if (code.includes('AccessDenied')) {
    // The bucket probe distinguishes the two causes of a 403 on a write.
    if (bucketStep && bucketStep !== 'ok' && bucketStep.includes('AccessDenied')) {
      return 'The bucket name does not match, or the token is scoped to a different bucket. Check S3_BUCKET is exactly the name R2 shows — spelling included.';
    }
    if (bucketStep === 'ok') {
      return 'The bucket is found and readable, so the name is right — the token just lacks permission to write. Edit the R2 token: it needs Object Read & Write, and must be scoped to this bucket.';
    }
    return 'The token is valid but not allowed to write here — re-check that it has Object Read & Write and is scoped to this bucket.';
  }
  if (code.includes('SignatureDoesNotMatch'))
    return 'The secret key does not match the access key ID — re-copy both from the R2 token, and check for a trailing space.';
  if (code.includes('InvalidAccessKeyId'))
    return 'The access key ID is not recognised — it was probably copied incompletely.';
  if (code.includes('NoSuchBucket'))
    return 'The bucket name does not match. It must be exactly what R2 shows.';
  if (code.includes('ENOTFOUND') || code.includes('ECONNREFUSED'))
    return 'The endpoint address is wrong — check S3_ENDPOINT is the account URL with no bucket name and no trailing slash.';
  if (code.includes('not found'))
    return 'The object was written but could not be read back — this is the storage driver, not your configuration.';
  return 'See the code above — it identifies which setting is wrong.';
}

export function StorageCheckButton() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  async function run() {
    setBusy(true);
    setResult(null);
    try {
      const res = await fetch('/api/storage-check', { method: 'POST' });
      const json = (await res.json()) as Result;
      setResult(json);
    } catch {
      setResult({ error: 'The request did not complete.' });
    } finally {
      setBusy(false);
    }
  }

  const failed = result && ('failed_at' in result || 'error' in result);

  return (
    <div className="card" style={{ padding: '14px 16px', marginBottom: 20 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong>Storage</strong>
        <button onClick={run} disabled={busy} type="button">
          {busy ? 'Testing…' : 'Test storage'}
        </button>
        <span className="muted" style={{ fontSize: 13 }}>
          Writes a throwaway file to the object store, reads it back, deletes it.
        </span>
      </div>

      {result && 'error' in result && (
        <p style={{ marginTop: 12, color: 'var(--st-oos-text, #b3261e)' }}>
          {result.error}
        </p>
      )}

      {result && !('error' in result) && (
        <div style={{ marginTop: 12, fontSize: 14 }}>
          {result.ok ? (
            <p style={{ margin: 0, color: 'var(--st-ok-text, #1b6b3a)' }}>
              <strong>Storage works.</strong> Written, read back and deleted in{' '}
              {result.took_ms} ms. Certificates can be issued.
            </p>
          ) : (
            <>
              <p style={{ margin: 0, color: 'var(--st-oos-text, #b3261e)' }}>
                <strong>Storage failed at: {result.failed_at}.</strong>{' '}
                {result.steps[result.failed_at]}
              </p>
              <p className="muted" style={{ margin: '6px 0 0' }}>
                {advice(result.steps[result.failed_at] ?? '', result.steps.bucket)}
              </p>
            </>
          )}

          <p className="muted mono" style={{ margin: '10px 0 0', fontSize: 12 }}>
            driver {result.config.driver}
            {result.config.missing_settings.length > 0 &&
              ` · missing ${result.config.missing_settings.join(', ')}`}
            {' · '}
            {Object.entries(result.steps)
              .map(([k, v]) => `${k}: ${v}`)
              .join(' | ')}
          </p>

          <p className="muted mono" style={{ margin: '6px 0 0', fontSize: 12 }}>
            bucket “{result.config.bucket}” · endpoint {result.config.endpoint_host} ·
            key ending {result.config.key_id_tail}
          </p>
        </div>
      )}
    </div>
  );
}
