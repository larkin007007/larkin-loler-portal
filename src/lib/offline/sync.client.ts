'use client';

import {
  offlineDb,
  newClientUuid,
  type DraftInspection,
  type QueuedPhoto,
} from './db.client';
import { syncInspection } from '@/app/app/examine/sync-actions';

/**
 * The sync engine.
 *
 * Spec Ch.16: "Sync starts automatically when connectivity returns, is
 * resumable, and is idempotent."
 *
 * How each of those is met:
 *
 *   Automatic   `navigator.onLine` plus the 'online' event drives a run. Nothing
 *               asks the examiner to press anything. A failed run also quietly
 *               retries on a timer, because a phone in a plant room goes
 *               in and out of signal without ever firing an event.
 *
 *   Resumable   Each photo keeps `bytesSent`. Before sending, the client asks
 *               the server how many bytes it already holds and continues from
 *               there. A run that dies at 60% resumes at 60%.
 *
 *   Idempotent  The server deduplicates on the client-generated UUIDs. This
 *               engine is therefore safe to run twice, which it will be —
 *               any retry after a dropped connection re-sends work the server
 *               may already have.
 *
 * Order is enforced here too: a photo is never sent before its parent record
 * has been accepted (Ch.16 "Order": "The record is small and matters more;
 * photos are large and slow").
 */

export type SyncProgress = {
  running: boolean;
  pendingDrafts: number;
  pendingPhotos: number;
  failed: number;
  lastMessage: string | null;
};

type Listener = (p: SyncProgress) => void;
const listeners = new Set<Listener>();
let running = false;

function emit(p: SyncProgress) {
  listeners.forEach((l) => l(p));
}

export function onSyncProgress(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export async function countPending(): Promise<SyncProgress> {
  const db = offlineDb();
  const [pendingDrafts, pendingPhotos, failedDrafts, failedPhotos] =
    await Promise.all([
      db.drafts.where('status').anyOf('editing', 'ready', 'failed').count(),
      db.photos.where('status').anyOf('queued', 'failed').count(),
      db.drafts.where('status').equals('failed').count(),
      db.photos.where('status').equals('failed').count(),
    ]);
  return {
    running,
    pendingDrafts,
    pendingPhotos,
    failed: failedDrafts + failedPhotos,
    lastMessage: null,
  };
}

async function log(
  kind: 'inspection' | 'photo' | 'reconcile',
  clientUuid: string,
  outcome: 'ok' | 'duplicate' | 'failed',
  detail: string
) {
  try {
    await offlineDb().syncLog.add({
      at: new Date().toISOString(),
      kind,
      clientUuid,
      outcome,
      detail,
    });
  } catch {
    // a logging failure must never abort a sync
  }
}

/**
 * One full pass: drafts first (small, and the parent of every photo), then
 * photos for the drafts the server has accepted.
 */
export async function runSync(): Promise<SyncProgress> {
  if (running) return countPending();
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return countPending();
  }

  running = true;
  emit({ ...(await countPending()), running: true, lastMessage: 'Syncing…' });

  const db = offlineDb();
  let lastMessage: string | null = null;

  try {
    // ---- 1. drafts ------------------------------------------------------
    const drafts = await db.drafts
      .where('status')
      .anyOf('editing', 'ready', 'failed')
      .toArray();

    for (const d of drafts) {
      if (d.status === 'editing') continue; // not finished yet — leave it alone

      await db.drafts.update(d.clientUuid, { status: 'syncing' });

      const res = await syncInspection({
        clientUuid: d.clientUuid,
        assetId: d.assetId,
        examinationType: d.examinationType,
        intervalMonths: d.intervalMonths ?? null,
        result: d.result,
        examinedAt: d.examinedAt,
        nextDueAt: d.nextDueAt,
        capturedAt: d.capturedAt,
        formData: d.formData,
        premisesName: d.premisesName ?? null,
        premisesAddress: d.premisesAddress ?? null,
        reportAnswers: d.reportAnswers ?? null,
        testsCarriedOut: d.testsCarriedOut ?? null,
        reportChecks: d.reportChecks ?? null,
        reportFields: d.reportFields ?? null,
        serverVersion: d.serverVersion,
      });

      if (res.ok) {
        await db.drafts.update(d.clientUuid, {
          status: 'synced',
          serverInspectionId: res.inspectionId,
          certificateState: res.certificateState,
          lastError: null,
          capturedAt: d.capturedAt ?? new Date().toISOString(),
        });
        await log(
          res.created ? 'inspection' : 'reconcile',
          d.clientUuid,
          res.created ? 'ok' : 'duplicate',
          res.created ? 'accepted, awaiting approval' : 'already on the server'
        );
        lastMessage = res.created
          ? 'Uploaded. Awaiting administrator approval.'
          : 'Already uploaded.';
      } else if (res.code === 'conflict') {
        await db.drafts.update(d.clientUuid, {
          status: 'failed',
          lastError: res.message,
          attempts: (d.attempts ?? 0) + 1,
        });
        await log('inspection', d.clientUuid, 'failed', `conflict: ${res.message}`);
        lastMessage = res.message;
      } else {
        await db.drafts.update(d.clientUuid, {
          status: 'failed',
          lastError: res.message,
          attempts: (d.attempts ?? 0) + 1,
        });
        await log('inspection', d.clientUuid, 'failed', res.message);
        lastMessage = res.message;
      }
    }

    // ---- 2. photos, but only for accepted parents ------------------------
    const acceptedParents = new Set(
      (await db.drafts.where('status').equals('synced').toArray()).map(
        (d) => d.clientUuid
      )
    );

    const photos = await db.photos
      .where('status')
      .anyOf('queued', 'failed', 'uploading')
      .toArray();

    for (const p of photos) {
      if (!acceptedParents.has(p.draftClientUuid)) {
        // Ch.16 "Order": never send a photo before its record is accepted.
        continue;
      }
      await uploadPhoto(p, lastMessage);
    }

    const after = await countPending();
    lastMessage =
      lastMessage ??
      (after.pendingDrafts + after.pendingPhotos === 0
        ? 'Everything on this device is uploaded.'
        : 'Some items still waiting.');

    running = false;
    const final = { ...after, running: false, lastMessage };
    emit(final);
    return final;
  } catch (e) {
    running = false;
    const final = {
      ...(await countPending()),
      running: false,
      lastMessage: e instanceof Error ? e.message : 'Sync error',
    };
    emit(final);
    return final;
  }
}

/** Chunk size. Small enough that one chunk survives a 20-second signal window. */
const CHUNK = 256 * 1024;

async function uploadPhoto(p: QueuedPhoto, priorMessage: string | null) {
  const db = offlineDb();
  void priorMessage;

  try {
    await db.photos.update(p.clientPhotoId, { status: 'uploading' });

    // --- resume point -----------------------------------------------------
    const probe = await fetch(
      `/api/sync/photo?probe=1&clientPhotoId=${encodeURIComponent(p.clientPhotoId)}&clientUuid=${encodeURIComponent(p.draftClientUuid)}`,
      { method: 'POST' }
    );
    const probeJson = (await probe.json()) as { have?: number };
    let offset = probeJson.have ?? 0;

    const total = p.blob.size;

    while (offset < total) {
      const slice = p.blob.slice(offset, Math.min(offset + CHUNK, total));
      const body = await slice.arrayBuffer();

      const res = await fetch(
        `/api/sync/photo?clientPhotoId=${encodeURIComponent(p.clientPhotoId)}&clientUuid=${encodeURIComponent(p.draftClientUuid)}&declaredBytes=${total}&offset=${offset}`,
        { method: 'POST', body, headers: { 'Content-Type': 'application/octet-stream' } }
      );
      const json = (await res.json()) as {
        ok: boolean;
        have?: number;
        complete?: boolean;
        error?: string;
      };

      if (!json.ok) {
        throw new Error(json.error ?? 'upload rejected');
      }
      // The server is the authority on how much it holds. If it says less than
      // we thought, we believe it and go back to where it is.
      offset = json.have ?? offset;
      await db.photos.update(p.clientPhotoId, { bytesSent: offset });

      if (json.complete) break;
    }

    await db.photos.update(p.clientPhotoId, {
      status: 'uploaded',
      bytesSent: total,
      lastError: null,
    });
    await log('photo', p.clientPhotoId, 'ok', `${total} bytes uploaded`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'upload failed';
    await db.photos.update(p.clientPhotoId, { status: 'failed', lastError: msg });
    await log('photo', p.clientPhotoId, 'failed', msg);
  }
}

/** Start the background on-reconnect loop. Safe to call more than once. */
let wired = false;
export function startSyncLoop() {
  if (wired || typeof window === 'undefined') return;
  wired = true;

  window.addEventListener('online', () => {
    void runSync();
  });

  // A phone in a plant room goes in and out of signal without firing 'online'.
  // A slow timer picks up what the event missed.
  window.setInterval(() => {
    if (navigator.onLine) void runSync();
  }, 45_000);

  void runSync();
}

export { newClientUuid };
export type { DraftInspection, QueuedPhoto };
