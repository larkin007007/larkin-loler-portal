import 'server-only';

/**
 * Object storage.
 *
 * Spec Ch.11: "Files — S3-compatible only (Cloudflare R2). Private buckets,
 * presigned URLs, no egress charges. The same SDK works against MinIO locally,
 * which is what makes any future on-prem move a configuration change."
 *
 * Spec Ch.14 rule 2: "Buckets private by default. A public bucket is how client
 * documents end up indexed by search engines."
 *
 * Two drivers, chosen by STORAGE_DRIVER:
 *
 *   local  writes under PHOTO_STORAGE_ROOT. Development only — a container
 *          filesystem is ephemeral, so on a real host every photo would be
 *          lost at the next deploy. It exists so `npm run dev` works with no
 *          cloud account.
 *
 *   s3     Cloudflare R2 (or any S3-compatible store). This is what production
 *          must use. Because the API below is the same for both, switching is
 *          a configuration change and not a code change.
 */

export type StorageDriver = 'local' | 's3';

export interface ObjectStore {
  /**
   * Append a chunk to a partially-received object.
   *
   * `offset` must equal the number of bytes already stored, or the write is
   * refused — that is what makes a retried chunk idempotent rather than
   * corrupting.
   */
  append(key: string, chunk: Uint8Array, offset: number): Promise<{ have: number }>;

  /** Bytes already stored for this key, 0 if nothing. */
  sizeOf(key: string): Promise<number>;

  /** Read the whole object back — used to checksum and content-sniff. */
  read(key: string): Promise<Uint8Array>;

  /** Promote a completed object and discard the partial. */
  finalise(key: string, bytes: Uint8Array): Promise<void>;

  /** Remove a partial object after a validation failure. */
  discard(key: string): Promise<void>;
}

function driver(): StorageDriver {
  return process.env.STORAGE_DRIVER === 's3' ? 's3' : 'local';
}

// ---------------------------------------------------------------------------
// Local driver
// ---------------------------------------------------------------------------
class LocalStore implements ObjectStore {
  constructor(private root: string) {}

  private part(key: string) {
    return `${this.root}/${key}.part`;
  }
  private final(key: string) {
    return `${this.root}/${key}`;
  }

  private async ensure(dir: string) {
    const { promises: fs } = await import('node:fs');
    await fs.mkdir(dir, { recursive: true });
  }

  async sizeOf(key: string) {
    const { promises: fs } = await import('node:fs');
    const path = await import('node:path');
    try {
      return (await fs.stat(this.part(key))).size;
    } catch {
      try {
        return (await fs.stat(this.final(key))).size;
      } catch {
        void path;
        return 0;
      }
    }
  }

  async append(key: string, chunk: Uint8Array, offset: number) {
    const { promises: fs } = await import('node:fs');
    const path = await import('node:path');
    await this.ensure(path.dirname(this.part(key)));

    const have = await this.sizeOf(key);
    if (offset !== have) return { have }; // caller resends from `have`

    await fs.appendFile(this.part(key), chunk);
    return { have: have + chunk.length };
  }

  async read(key: string) {
    const { promises: fs } = await import('node:fs');
    // A crash between finalise() and the database commit leaves the object
    // finalised with no row pointing at it. Reading must still work so the
    // retry can recover rather than failing with ENOENT for ever.
    try {
      return new Uint8Array(await fs.readFile(this.part(key)));
    } catch {
      return new Uint8Array(await fs.readFile(this.final(key)));
    }
  }

  async finalise(key: string, bytes: Uint8Array) {
    const { promises: fs } = await import('node:fs');
    const path = await import('node:path');
    await this.ensure(path.dirname(this.final(key)));
    await fs.writeFile(this.final(key), bytes);
    await fs.rm(this.part(key), { force: true });
  }

  async discard(key: string) {
    const { promises: fs } = await import('node:fs');
    await fs.rm(this.part(key), { force: true });
    await fs.rm(this.final(key), { force: true });
  }
}

// ---------------------------------------------------------------------------
// S3 / R2 driver
// ---------------------------------------------------------------------------
class S3Store implements ObjectStore {
  private client: import('@aws-sdk/client-s3').S3Client | null = null;
  private bucket: string;

  constructor() {
    // Trim: a value pasted into a web form very often carries a trailing
    // newline or space. AWS signs the raw string, so a stray \n produces
    // SignatureDoesNotMatch — which looks like a wrong key, not a stray byte.
    this.bucket = (process.env.S3_BUCKET ?? '').trim();
    if (!this.bucket) {
      throw new Error('S3_BUCKET is not set but STORAGE_DRIVER=s3');
    }
  }

  private async s3() {
    if (!this.client) {
      const { S3Client } = await import('@aws-sdk/client-s3');
      this.client = new S3Client({
        region: (process.env.S3_REGION ?? 'auto').trim(),
        endpoint: (process.env.S3_ENDPOINT ?? '').trim() || undefined,
        credentials: {
          accessKeyId: (process.env.S3_ACCESS_KEY_ID ?? '').trim(),
          secretAccessKey: (process.env.S3_SECRET_ACCESS_KEY ?? '').trim(),
        },
        forcePathStyle: true, // R2 and MinIO both need this

        // AWS SDK 3.699+ adds a CRC32 checksum header to PutObject by default
        // (WHEN_SUPPORTED). R2 does not accept it on every path, and the
        // failure is an opaque 400. WHEN_REQUIRED sends a checksum only when
        // the operation demands one — which PutObject does not.
        requestChecksumCalculation: 'WHEN_REQUIRED',
        responseChecksumValidation: 'WHEN_REQUIRED',
      });
    }
    return this.client;
  }

  /**
   * The configured client, for a diagnostic that is not an ObjectStore
   * operation (HeadBucket). Keeping it here means the probe uses exactly the
   * same endpoint, credentials and checksum settings as a real write.
   */
  clientForProbe() {
    // s3() is async only because it lazily imports the SDK; the probe awaits
    // storageBucketProbe() which awaits this through the same path, so a
    // synchronous return of the cached client is only safe after first use.
    // To keep it simple and correct, kick off construction if needed and
    // return a thin wrapper that awaits s3() before sending.
    return {
      send: async (command: unknown) => {
        const client = await this.s3();
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        return client.send(command as any);
      },
    };
  }

  private partKey(key: string) {
    return `${key}.part`;
  }

  async sizeOf(key: string) {
    const { HeadObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.s3();
    for (const k of [this.partKey(key), key]) {
      try {
        const head = await client.send(
          new HeadObjectCommand({ Bucket: this.bucket, Key: k })
        );
        if (typeof head.ContentLength === 'number') return head.ContentLength;
      } catch {
        // not there — try the next candidate
      }
    }
    return 0;
  }

  /**
   * S3 has no append. A partial object is re-uploaded with the new chunk
   * appended, which is correct but O(n) per chunk — so the client sends few,
   * large chunks rather than many small ones. Range-based multipart would be
   * the optimisation if this ever becomes hot; at 300 KB photos it is not.
   */
  async append(key: string, chunk: Uint8Array, offset: number) {
    const { PutObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.s3();

    const have = await this.sizeOf(key);
    if (offset !== have) return { have };

    let existing: Uint8Array = new Uint8Array();
    if (have > 0) {
      existing = await this.read(key);
    }
    const merged = new Uint8Array(existing.length + chunk.length);
    merged.set(existing, 0);
    merged.set(chunk, existing.length);

    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: this.partKey(key),
        Body: merged,
        ContentType: 'application/octet-stream',
      })
    );
    return { have: merged.length };
  }

  async read(key: string) {
    const { GetObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.s3();

    // Two candidates, same order and same reason as LocalStore.read: a
    // half-received object lives at `<key>.part`, a completed one at `<key>`,
    // and finalise() promotes by writing `<key>` then deleting the `.part`.
    // Reading only the `.part` meant every download after a successful
    // finalise failed with NoSuchKey — the object was there, the reader was
    // looking at a name that had deliberately been cleaned up.
    for (const k of [this.partKey(key), key]) {
      try {
        const res = await client.send(
          new GetObjectCommand({ Bucket: this.bucket, Key: k })
        );
        const bytes = await res.Body!.transformToByteArray();
        return new Uint8Array(bytes);
      } catch {
        // not there — try the next candidate
      }
    }
    throw new Error(`object not found: ${key}`);
  }

  async finalise(key: string, bytes: Uint8Array) {
    const { PutObjectCommand, DeleteObjectCommand } = await import(
      '@aws-sdk/client-s3'
    );
    const client = await this.s3();

    // Ch.14 rule 6: version, never overwrite. The key contains the client's
    // uuid, so a re-taken photo is a new object rather than a replacement.
    //
    // ContentType is octet-stream, not a guess: the authoritative type is
    // sniffed from the bytes on upload and stored on the documents row, and
    // that is what the download route sends. This object is only ever read
    // back through the app, never served straight out of the bucket.
    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: bytes,
        ContentType: 'application/octet-stream',
      })
    );
    await client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: this.partKey(key) })
    );
  }

  async discard(key: string) {
    const { DeleteObjectCommand } = await import('@aws-sdk/client-s3');
    const client = await this.s3();
    for (const k of [this.partKey(key), key]) {
      await client
        .send(new DeleteObjectCommand({ Bucket: this.bucket, Key: k }))
        .catch(() => {});
    }
  }
}

let _store: ObjectStore | null = null;

export function objectStore(): ObjectStore {
  if (_store) return _store;

  if (driver() === 's3') {
    _store = new S3Store();
  } else {
    _store = new LocalStore(process.env.PHOTO_STORAGE_ROOT ?? '/tmp/loler_uploads');
  }
  return _store;
}

/** True when bytes are going to a real bucket. Surfaced in the UI as a warning. */
export function storageIsEphemeral(): boolean {
  return driver() === 'local';
}

/**
 * True when issuing a certificate would put its bytes somewhere that will not
 * survive — i.e. the local driver on a deployed host.
 *
 * The distinction matters. On a laptop, /tmp is fine: it is how the whole app
 * is developed and tested, and refusing there would make the certificate flow
 * impossible to work on at all. On Vercel, /tmp is per-instance and
 * per-invocation — a certificate written now is gone by the time anyone
 * clicks download, and the client has been handed a statutory record nobody
 * can produce.
 *
 * `VERCEL` is set by the platform (any value). That is the signal used, rather
 * than NODE_ENV: the local preview also runs a production build, and checking
 * NODE_ENV would break the very flow this guards. STORAGE_REQUIRE_DURABLE is
 * an explicit override for a self-hosted container on an ephemeral root.
 */
export function certificateStorageIsDurable(): boolean {
  // Read through a variable, not `process.env.VERCEL` literally: the bundler
  // folds a literal `process.env.X` to its build-time value, and this app is
  // built without VERCEL set — so the guard would silently never fire on the
  // one host that needs it.
  const env = process.env;
  const deployed = Boolean(env['VERCEL']) || env['STORAGE_REQUIRE_DURABLE'] === '1';
  if (!deployed) return true; // nowhere it can be lost: /tmp is the intended store
  return driver() === 's3';
}

/**
 * Which required settings are missing for the chosen driver, by name only.
 *
 * Driver selection alone is not enough to know a certificate can be issued:
 * `STORAGE_DRIVER=s3` with no bucket compiles, boots, serves pages, and then
 * throws on the first upload — by which point an examiner is standing at a
 * forklift. This turns "s3 is configured" into "s3 is configured *and* has the
 * five values it needs", so /api/health can answer it before that happens.
 *
 * Names only, never values: this is shown by an unauthenticated probe.
 */
export function storageConfigProblems(): string[] {
  const env = process.env;
  if (driver() === 'local') return []; // nothing to be missing

  const missing: string[] = [];
  for (const name of [
    'S3_ENDPOINT',
    'S3_BUCKET',
    'S3_ACCESS_KEY_ID',
    'S3_SECRET_ACCESS_KEY',
  ]) {
    if (!env[name]) missing.push(name);
  }
  return missing;
}

/**
 * Can the configured credentials see the configured bucket at all?
 *
 * R2 answers `AccessDenied` (403) to a PutObject for two quite different
 * reasons, and the write error alone cannot tell them apart:
 *
 *   - the bucket name is wrong, so a token scoped to the real bucket cannot
 *     see this one;   or
 *   - the token has no write permission.
 *
 * A HeadBucket separates them. If it succeeds the bucket exists and the name
 * is right, so the problem is the token's permissions. If it fails the naming
 * is wrong (or the token is scoped elsewhere entirely).
 *
 * Returns a code, never a message — the caller is an authenticated-but-possibly
 * -unauthorised endpoint.
 */
export async function storageBucketProbe(): Promise<{ ok: boolean; code: string }> {
  if (driver() !== 's3') return { ok: false, code: 'local_driver' };
  if (storageConfigProblems().length > 0) return { ok: false, code: 'not_configured' };

  try {
    const { HeadBucketCommand } = await import('@aws-sdk/client-s3');
    const bucket = (process.env.S3_BUCKET ?? '').trim();
    const client = new S3Store().clientForProbe();
    await client.send(new HeadBucketCommand({ Bucket: bucket }));
    return { ok: true, code: 'ok' };
  } catch (err) {
    const e = err as { Code?: string; code?: string; name?: string };
    return { ok: false, code: String(e?.Code ?? e?.code ?? e?.name ?? 'unknown') };
  }
}
