'use client';

import Dexie, { type Table } from 'dexie';

/**
 * The offline store.
 *
 * Spec Ch.16: "Local store: IndexedDB (Dexie) holding draft examinations,
 * queued photos and a reference cache of the day's assets."
 *
 * Everything in here lives on the device. Nothing in this file talks to the
 * network, and nothing in it needs the network to work — which is the whole
 * point: Ch.7 says "First paint must not depend on the network."
 *
 * Three rules from Ch.16 that shape the schema:
 *
 *   Identity    "Client-generated UUIDs for drafts and photos so the server can
 *                deduplicate on retry. Never rely on a server-assigned ID
 *                before sync."  -> clientUuid is the primary key, generated
 *                here with crypto.randomUUID().
 *
 *   Survives    "The form must survive a phone call, a screen lock, a battery
 *                death and an app switch. Autosave to local storage, restore on
 *                open, no data questions."  -> every field change writes here
 *                within a second (see useAutosave).
 *
 *   Order       "Sync the examination record first, then photos against its ID.
 *                The record is small and matters more; photos are large and
 *                slow."  -> photos carry a foreign key to the draft's clientUuid
 *                and the sync loop refuses to send one before its parent.
 */

export type DraftStatus = 'editing' | 'ready' | 'syncing' | 'synced' | 'failed';

export type DraftInspection = {
  /** client-generated UUID — the id the server will deduplicate on */
  clientUuid: string;

  assetId: string;
  assetTag: string;
  description: string;

  /** the examination's CODE (THOROUGH_6M), or a legacy label phrase */
  examinationType: string;
  /**
   * The interval this examination was captured against, in calendar months.
   *
   * Added 21 Dec 2026 with the configurable types. Stored on the draft so the
   * record of how nextDueAt was worked out travels with the record — a report
   * printed a year later must be able to say "within an interval of 6 months"
   * truthfully even if an administrator has since changed the type's default.
   * Null means the type sets no interval (exceptional circumstances).
   */
  intervalMonths?: number | null;
  result: 'pass' | 'pass_defects' | 'fail' | '';

  /** ISO timestamps. capturedAt is when the examiner finished, on the device. */
  examinedAt: string;
  nextDueAt: string;
  capturedAt: string | null;

  formData: Record<string, unknown>;

  /**
   * "Address of premises at which the examination was made." Snapshotted onto
   * the inspection rather than referenced, so correcting the address list later
   * cannot rewrite a report that has already been signed (migration 021).
   */
  premisesName?: string | null;
  premisesAddress?: string | null;

  /**
   * The answers the report prints: first_after_install, installed_correctly,
   * and the four interval/scheme answers from the examination type.
   */
  reportAnswers?: Record<string, unknown> | null;

  /** "Particulars of any tests carried out as part of the examination." */
  testsCarriedOut?: string | null;

  /**
   * The ticks and comments against the machine-specific report's checklist,
   * keyed by the form's own item reference:
   *   { "5.1.4": { tick: "DEFECT", comment: "Bent, 8mm over 500mm" } }
   * Only present for the four QC-LARK report types — the statutory LOLER form
   * has no checklist. Written to inspections.report_checks at sync (migration
   * 022). Held on the draft so a form captured in a basement keeps its answers.
   */
  reportChecks?: Record<string, { tick?: string; comment?: string }> | null;

  /** The report's own free-text blocks: additional_information, forks
   *  dimension/wear, other_tests. Written to inspections.report_fields. */
  reportFields?: Record<string, string | null | undefined> | null;

  /**
   * Ch.16 Conflict: "Last-write-wins is wrong for statutory records. Detect by
   * version plus updated_at, then present both versions to the examiner."
   */
  deviceUpdatedAt: string;
  serverVersion: string | null;

  status: DraftStatus;
  lastError: string | null;
  attempts: number;

  /** set once the server accepts it */
  serverInspectionId: string | null;
  /** the certificate state the server reports for it */
  certificateState: string | null;
};

export type QueuedPhoto = {
  /** client-generated UUID */
  clientPhotoId: string;
  /** parent draft */
  draftClientUuid: string;

  filename: string;
  mimeType: string;
  /** downscaled bytes — Ch.14: 2000px longest edge, ~300 KB */
  blob: Blob;
  bytes: number;

  status: 'queued' | 'uploading' | 'uploaded' | 'failed';
  /** bytes the server already holds, so a retry resumes rather than restarts */
  bytesSent: number;
  lastError: string | null;
};

/** A cached copy of the register so the form opens with no network. */
export type CachedAsset = {
  id: string;
  assetTag: string;
  description: string;
  customerName: string;
  status: string;
  nextDueAt: string | null;
  lastExaminedAt: string | null;
  /**
   * The default for "Address of premises at which the examination was made"
   * (Larkin, 22 Dec 2026: "default to location of the asset with the address of
   * the customer"). Cached with the asset because the picker must open already
   * filled in, with no network.
   */
  customerId?: string | null;
  customerAddress?: string | null;
  siteName?: string | null;
  siteAddress?: string | null;
  /**
   * The examination type this machine was last examined under, so the capture
   * screen opens already on it (Larkin, 22 Dec 2026). A code or a label —
   * whichever the last inspection recorded — so the screen matches on both.
   * Absent for a machine never examined, and on any cache entry written before
   * this existed; both mean "nothing to default to".
   */
  lastExaminationType?: string | null;
  cachedAt: string;
};

/**
 * A cached copy of the work queue, so "what am I doing next" survives a
 * dead zone.
 *
 * Added 18 Dec 2026 with the auto-advance feature. The queue is what decides
 * which asset the form opens on, so if it only existed on the server the feature
 * would stop working in exactly the place it is needed — the basement, with no
 * signal. Ch.16's "a reference cache of the day's assets" is the same idea
 * applied to the same problem.
 *
 * Kept in its own table rather than bolted onto CachedAsset: a queue entry is a
 * decision by the office with its own id and its own note, and an asset may be
 * on the register without being on the queue.
 */
export type CachedQueueItem = {
  /** exam_queue.id */
  queueId: string;
  assetId: string;
  assetTag: string;
  description: string;
  customerId: string;
  customerName: string;
  status: string;
  nextDueAt: string | null;
  note: string | null;
  /** the server said this was examined before today's date, when it was cached */
  examinedToday: boolean;
  cachedAt: string;
};

/**
 * A cached copy of the examination-type list.
 *
 * Added 21 Dec 2026 with the configurable types screen. The capture form is
 * offline-first, and the type list decides two things the form cannot guess:
 * the next due date (the interval in months) and the four answers printed on
 * the report. A form that can open with no signal but cannot say when the next
 * examination is due is not an offline form, so the list is cached here.
 *
 * `code` is the IndexedDB primary key because it is also the stable identifier
 * that gets written on `inspections.examination_type`.
 */
export type CachedExamType = {
  code: string;
  label: string;
  defaultIntervalMonths: number | null;
  sortOrder: number;
  answers: {
    within_6_months: 'YES' | 'NO';
    within_12_months: 'YES' | 'NO';
    exam_scheme: 'YES' | 'NO';
    exceptional_circumstances: 'YES' | 'NO';
  };
  /** Which report layout this type prints. Absent on entries cached before
   *  report types existed — treated as 'LOLER', the statutory form. */
  reportType?: string | null;
  cachedAt: string;
};

/**
 * A cached premises address.
 *
 * Added 22 Dec 2026 with the address picker. The capture form is offline-first,
 * and a dropdown that only fills when you have signal is empty in exactly the
 * place the work is: a basement plant room. So the list is cached beside the
 * register and the examination types.
 */
export type CachedPremisesAddress = {
  id: string;
  name: string | null;
  address: string;
  customerId: string | null;
  lastUsedAt: string | null;
  cachedAt: string;
};

/** One row per sync attempt — Ch.16 "Observability". */
export type SyncLogEntry = {
  id?: number;
  at: string;
  kind: 'inspection' | 'photo' | 'reconcile';
  clientUuid: string;
  outcome: 'ok' | 'duplicate' | 'failed';
  detail: string;
};

class LolerOfflineDb extends Dexie {
  drafts!: Table<DraftInspection, string>;
  /**
   * The premises address list, cached so the picker works with no network.
   *
   * A separate table rather than a field on the draft: the list is shared by
   * every examination in the visit, not owned by one draft.
   */
  premises?: Table<CachedPremisesAddress, string>;
  photos!: Table<QueuedPhoto, string>;
  assets!: Table<CachedAsset, string>;
  queue!: Table<CachedQueueItem, string>;
  examTypes!: Table<CachedExamType, string>;
  syncLog!: Table<SyncLogEntry, number>;

  constructor() {
    super('loler_offline');

    // Dexie requires an explicit version history. v1 is the shape above.
    this.version(1).stores({
      drafts: 'clientUuid, status, assetId, deviceUpdatedAt',
      photos: 'clientPhotoId, draftClientUuid, status',
      assets: 'id, assetTag, status',
      syncLog: '++id, at, kind, clientUuid',
    });

    // v2 adds the work queue cache (18 Dec 2026, auto-advance). Additive: no
    // existing table changes shape, so nothing has to be migrated and a device
    // that never loads this version keeps working on v1 until it does.
    this.version(2).stores({
      drafts: 'clientUuid, status, assetId, deviceUpdatedAt',
      photos: 'clientPhotoId, draftClientUuid, status',
      assets: 'id, assetTag, status',
      queue: 'queueId, assetId, customerName, assetTag',
      syncLog: '++id, at, kind, clientUuid',
    });

    // v3 adds the examination-type cache (21 Dec 2026, configurable types).
    // Additive again: no existing table changes shape.
    this.version(3).stores({
      drafts: 'clientUuid, status, assetId, deviceUpdatedAt',
      photos: 'clientPhotoId, draftClientUuid, status',
      assets: 'id, assetTag, status',
      queue: 'queueId, assetId, customerName, assetTag',
      examTypes: 'code, sortOrder',
      syncLog: '++id, at, kind, clientUuid',
    });

    // v4 adds the premises address cache (22 Dec 2026, address picker).
    // Additive once more: no existing table changes shape, so a device that
    // never opens this version keeps its data intact on v3.
    this.version(4).stores({
      drafts: 'clientUuid, status, assetId, deviceUpdatedAt',
      photos: 'clientPhotoId, draftClientUuid, status',
      assets: 'id, assetTag, status',
      queue: 'queueId, assetId, customerName, assetTag',
      examTypes: 'code, sortOrder',
      premises: 'id, customerId, lastUsedAt',
      syncLog: '++id, at, kind, clientUuid',
    });
  }
}

let _db: LolerOfflineDb | null = null;

/**
 * The database handle. Dexie must only be constructed in the browser — this is
 * imported from client components only, and the `'use client'` at the top keeps
 * it out of the server bundle.
 */
export function offlineDb(): LolerOfflineDb {
  if (typeof window === 'undefined') {
    throw new Error('offlineDb() is browser-only');
  }
  if (!_db) _db = new LolerOfflineDb();
  return _db;
}

/** A fresh id for a draft or a photo. Never a server-assigned id (Ch.16). */
export function newClientUuid(): string {
  const c = globalThis.crypto as Crypto | undefined;

  if (c && typeof c.randomUUID === 'function') {
    return c.randomUUID();
  }

  // Fallback for an older browser that has getRandomValues but not randomUUID.
  const b = new Uint8Array(16);
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(b);
  } else {
    // No crypto at all: a v4-shaped id from Math.random. This is an offline
    // draft key, not a secret — the only property it needs is that two devices
    // do not collide.
    for (let i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
  }
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
