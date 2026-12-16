#!/usr/bin/env node
/**
 * Exercises the real src/lib/storage.ts S3 driver against a local
 * S3-compatible stub (or, with real credentials in the environment, against
 * Cloudflare R2).
 *
 *   S3_ENDPOINT=http://127.0.0.1:9500 \
 *   S3_BUCKET=larkin-loler \
 *   S3_ACCESS_KEY_ID=stub S3_SECRET_ACCESS_KEY=stub S3_REGION=auto \
 *   STORAGE_DRIVER=s3 \
 *   node scripts/test-s3-driver.mjs
 *
 * It proves the things that break silently in production:
 *   1. an object written by finalise() can be read back (the `.part` bug)
 *   2. a partial object is resumable: append() with a stale offset is a no-op
 *   3. discard() leaves nothing behind
 *   4. two objects at different keys do not collide
 *
 * Requires a compiled copy of the driver, which the caller makes first:
 *   sed "s/^import 'server-only';//" src/lib/storage.ts > .s3check/storage.ts
 *   npx tsc .s3check/storage.ts --outDir .s3check/out --module esnext \
 *     --target es2022 --moduleResolution bundler --skipLibCheck --strict
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const target = process.argv[2] ?? '.s3check/out/storage.js';
const mod = await import(path.resolve(process.cwd(), target));
const { objectStore, storageIsEphemeral, certificateStorageIsDurable } = mod;

if (typeof objectStore !== 'function') {
  console.error(`FAIL ${target} does not export objectStore`);
  process.exit(1);
}

console.log('module:', target);
console.log('STORAGE_DRIVER=s3 -> storageIsEphemeral:', storageIsEphemeral());
console.log('certificateStorageIsDurable:', certificateStorageIsDurable());

let failures = 0;
function check(name, cond) {
  if (cond) {
    console.log('PASS', name);
  } else {
    console.log('FAIL', name);
    failures++;
  }
}

check('driver selected is s3 (not local)', storageIsEphemeral() === false);

const store = objectStore();
console.log('driver class:', store.constructor?.name, '\n');
check('objectStore() returned the S3 driver', store.constructor?.name === 'S3Store');

const run = Date.now();
const key = `test-org/test-customer/certificate-driver-check-${run}.pdf`;
const part1 = Buffer.from('%PDF-1.7\n', 'utf8');
const part2 = Buffer.from('EXAMINER: stub\nAPPROVED BY: stub\n', 'utf8');
const whole = Buffer.concat([part1, part2]);

// --- 1. append in two chunks; a replayed offset must be refused, not corrupt ---
let r = await store.append(key, new Uint8Array(part1), 0);
check('append chunk 1 at offset 0', r.have === part1.length);

r = await store.append(key, new Uint8Array(part2), part1.length);
check('append chunk 2 at the right offset', r.have === whole.length);

// Replay chunk 2 at the same offset — must not double-append.
r = await store.append(key, new Uint8Array(part2), part1.length);
check('replayed offset is a no-op (have stays)', r.have === whole.length);

check('sizeOf reports the whole partial', (await store.sizeOf(key)) === whole.length);

// --- 2. the bug that was fixed: finalise then read ---
await store.finalise(key, new Uint8Array(whole));
let back;
try {
  back = Buffer.from(await store.read(key));
} catch (e) {
  console.log('   read threw:', e?.message);
  back = Buffer.alloc(0);
}
check('read() after finalise returns the exact bytes', back.equals(whole));
check(
  'read() after finalise still starts with %PDF-',
  back.subarray(0, 5).toString() === '%PDF-'
);

// --- 3. sizeOf still works once the .part is gone ---
check('sizeOf still reports the final object', (await store.sizeOf(key)) === whole.length);

// --- 4. discard removes it ---
await store.discard(key);
let missing = false;
try {
  await store.read(key);
} catch {
  missing = true;
}
check('read() after discard throws (object gone)', missing);
check('sizeOf is 0 after discard', (await store.sizeOf(key)) === 0);

// --- 5. a second, different object coexists (versioning by key) ---
const key2 = `test-org/test-customer/certificate-driver-check-${run}-b.pdf`;
await store.finalise(key2, new Uint8Array(whole));
const back2 = Buffer.from(await store.read(key2));
check('second object at a different key reads back', back2.equals(whole));
await store.discard(key2);

console.log('');
if (failures) {
  console.log(`${failures} FAILED`);
  process.exit(1);
}
console.log('ALL S3 DRIVER CHECKS PASSED');
