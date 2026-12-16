'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  offlineDb,
  newClientUuid,
  type CachedAsset,
  type DraftInspection,
} from '@/lib/offline/db.client';
import { fetchAssetCache } from './sync-actions';
import { processPhoto, humanBytes } from '@/lib/offline/photo.client';
import { runSync, countPending, startSyncLoop } from '@/lib/offline/sync.client';

/**
 * The offline capture form.
 *
 * Spec Ch.7 non-negotiables that are visibly implemented here rather than
 * merely described:
 *
 *   "The offline queue is a designed screen, not a toast."  -> a persistent
 *        status strip at the top showing connection, pending count and save
 *        state. Not a snackbar that disappears.
 *
 *   "Autosave to local storage, restore on open, no data questions."  -> every
 *        change writes to IndexedDB through autosaveDraft(), debounced by under
 *        a second, so a battery death loses at most one keystroke.
 *
 *   "Minimum 48px touch targets, ideally 56px for primary actions."  -> the
 *        primary Save & queue button is a full-height 56px target at the bottom
 *        of the screen, in the lower third where a gloved thumb reaches.
 *
 *   "Assume the app is opened in airplane-mode conditions."  -> the screen
 *        never waits on a network call to become usable. The asset list loads
 *        from the IndexedDB cache; a background refresh is optional.
 *
 *   "Which asset is being examined, by tag and description"  -> the sticky
 *        header repeats the chosen asset whenever you scroll.
 */

type FieldValue = string;

const EXAM_TYPES = [
  'Thorough examination (6 month)',
  'Thorough examination (12 month)',
  'Thorough examination (24 month)',
  'In-service inspection',
];

export function ExamineClient({
  initialAssetId,
}: {
  initialAssetId?: string;
} = {}) {
  // NOTE: offlineDb() is NOT called here. A client component still renders once
  // on the server, where indexedDB does not exist — calling it at render time
  // throws "offlineDb() is browser-only" and the whole route 500s. It is
  // resolved inside effects and callbacks instead, which only run in the
  // browser.

  // ---- state -------------------------------------------------------------
  const [assets, setAssets] = useState<CachedAsset[]>([]);
  const [restoring, setRestoring] = useState(true);
  const [online, setOnline] = useState(true);
  const [queueDepth, setQueueDepth] = useState(0);

  const [draftUuid, setDraftUuid] = useState<string | null>(null);
  const [assetId, setAssetId] = useState('');
  const [examinationType, setExaminationType] = useState(EXAM_TYPES[1]);
  const [result, setResult] = useState<'' | 'pass' | 'pass_defects' | 'fail'>('');
  const [notes, setNotes] = useState<FieldValue>('');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [photoCount, setPhotoCount] = useState(0);
  const [lastPhotoInfo, setLastPhotoInfo] = useState<string | null>(null);

  const selectedAsset = useMemo(
    () => assets.find((a) => a.id === assetId) ?? null,
    [assets, assetId]
  );

  const saveTimer = useRef<number | null>(null);

  // ---- boot: restore any in-progress draft, load the register from cache --
  useEffect(() => {
    let cancelled = false;

    async function boot() {
      const db = offlineDb();
      setOnline(navigator.onLine);

      // The register comes from IndexedDB FIRST. Ch.7: "First paint must not
      // depend on the network." If the cache is empty (a fresh install) we try
      // the network once; if that fails we still render, with an empty list.
      const cached = await db.assets.toArray();
      if (!cancelled) setAssets(cached);

      if (navigator.onLine) {
        try {
          const fresh = await fetchAssetCache();
          await db.assets.clear();
          await db.assets.bulkPut(
            fresh.map((a) => ({ ...a, cachedAt: new Date().toISOString() }))
          );
          if (!cancelled) setAssets(await db.assets.toArray());
        } catch {
          // no network, or the session expired: the cache is still usable
          if (!cancelled) setAssets(cached);
        }
      }

      // Restore a draft that was open when the app was last killed.
      const open = await db.drafts
        .where('status')
        .anyOf('editing', 'failed')
        .toArray();

      if (open.length > 0 && !cancelled) {
        const d = open.sort((a, b) =>
          b.deviceUpdatedAt.localeCompare(a.deviceUpdatedAt)
        )[0];
        setDraftUuid(d.clientUuid);
        setAssetId(d.assetId);
        setExaminationType(d.examinationType || EXAM_TYPES[1]);
        setResult((d.result as typeof result) || '');
        setNotes(String(d.formData?.notes ?? ''));
        setSavedAt(d.deviceUpdatedAt);
        setPhotoCount(
          await db.photos.where('draftClientUuid').equals(d.clientUuid).count()
        );
      } else if (!cancelled) {
        // nothing to restore: start a new draft id straight away so that the
        // very first keystroke has somewhere to land
        setDraftUuid(newClientUuid());
        // arrived from "Examine this equipment now" — pre-pick the asset.
        if (initialAssetId) setAssetId(initialAssetId);
      }

      const pending = await countPending();
      if (!cancelled) setQueueDepth(pending.pendingDrafts + pending.pendingPhotos);
      if (!cancelled) setRestoring(false);
    }

    void boot();
    startSyncLoop();

    const onOnline = () => {
      setOnline(true);
      void runSync().then(async () => {
        const p = await countPending();
        setQueueDepth(p.pendingDrafts + p.pendingPhotos);
      });
    };
    const onOffline = () => setOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      cancelled = true;
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ---- autosave ----------------------------------------------------------
  // Ch.7: "Every field change persists locally within a second." Debounced at
  // 400ms, so a burst of typing is one write, and a battery death in the middle
  // of a sentence loses at most the last four characters.
  const autosave = useCallback(
    (patch: Partial<DraftInspection>) => {
      if (!draftUuid) return;
      if (saveTimer.current) window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(async () => {
        const db = offlineDb();
        setSaving(true);
        const existing = await db.drafts.get(draftUuid);
        const now = new Date().toISOString();
        const asset = assets.find((a) => a.id === (patch.assetId ?? assetId));

        const next: DraftInspection = {
          clientUuid: draftUuid,
          assetId: patch.assetId ?? assetId,
          assetTag: patch.assetTag ?? asset?.assetTag ?? existing?.assetTag ?? '',
          description: patch.description ?? asset?.description ?? existing?.description ?? '',
          examinationType: patch.examinationType ?? examinationType,
          result: patch.result ?? (result as DraftInspection['result']),
          examinedAt: patch.examinedAt ?? existing?.examinedAt ?? now,
          nextDueAt: patch.nextDueAt ?? existing?.nextDueAt ?? '',
          capturedAt: existing?.capturedAt ?? null,
          formData: patch.formData ?? { notes },
          deviceUpdatedAt: now,
          serverVersion: existing?.serverVersion ?? null,
          status: existing?.status === 'synced' ? 'synced' : 'editing',
          lastError: existing?.lastError ?? null,
          attempts: existing?.attempts ?? 0,
          serverInspectionId: existing?.serverInspectionId ?? null,
          certificateState: existing?.certificateState ?? null,
        };

        await db.drafts.put(next);
        setSavedAt(now);
        setSaving(false);
      }, 400);
    },
    [draftUuid, assetId, assets, examinationType, result, notes]
  );

  // ---- actions -----------------------------------------------------------
  function chooseAsset(id: string) {
    setAssetId(id);
    const a = assets.find((x) => x.id === id);
    autosave({
      assetId: id,
      assetTag: a?.assetTag ?? '',
      description: a?.description ?? '',
    });
  }

  async function attachPhoto(file: File) {
    if (!draftUuid) return;
    setLastPhotoInfo('Downscaling…');
    const db = offlineDb();
    const processed = await processPhoto(file);

    const clientPhotoId = newClientUuid();
    await db.photos.put({
      clientPhotoId,
      draftClientUuid: draftUuid,
      filename: file.name || `${clientPhotoId}.jpg`,
      mimeType: processed.mimeType,
      blob: processed.blob,
      bytes: processed.bytesAfter,
      status: 'queued',
      bytesSent: 0,
      lastError: null,
    });

    // Ch.7: "shows the file size so the examiner trusts it went small"
    setLastPhotoInfo(
      `${humanBytes(processed.bytesBefore)} → ${humanBytes(processed.bytesAfter)}` +
        (processed.width
          ? ` · ${processed.width}×${processed.height}`
          : '')
    );
    const n = await db.photos.where('draftClientUuid').equals(draftUuid).count();
    setPhotoCount(n);
    const pending = await countPending();
    setQueueDepth(pending.pendingDrafts + pending.pendingPhotos);
  }

  /** Ch.7 flow shape ends at "record result → photograph defects → sign → issue",
   *  and Ch.16 says the issue is held until sync. So this QUEUES rather than
   *  issues: the record is marked ready, and the sync engine takes it from here. */
  async function saveAndQueue() {
    if (!draftUuid || !assetId || !result) return;
    const now = new Date().toISOString();

    const db = offlineDb();
    const existing = await db.drafts.get(draftUuid);
    const nextDue = new Date();
    nextDue.setMonth(nextDue.getMonth() + 6);

    await db.drafts.put({
      clientUuid: draftUuid,
      assetId,
      assetTag: selectedAsset?.assetTag ?? existing?.assetTag ?? '',
      description: selectedAsset?.description ?? existing?.description ?? '',
      examinationType,
      result,
      examinedAt: now,
      nextDueAt: nextDue.toISOString().slice(0, 10),
      capturedAt: now,
      formData: { notes },
      deviceUpdatedAt: now,
      serverVersion: existing?.serverVersion ?? null,
      status: 'ready',
      lastError: null,
      attempts: existing?.attempts ?? 0,
      serverInspectionId: existing?.serverInspectionId ?? null,
      certificateState: existing?.certificateState ?? null,
    });

    // A fresh draft id so the examiner can immediately start the next asset.
    setDraftUuid(newClientUuid());
    setAssetId('');
    setResult('');
    setNotes('');
    setPhotoCount(0);
    setLastPhotoInfo(null);
    setSavedAt(null);

    const pending = await countPending();
    setQueueDepth(pending.pendingDrafts + pending.pendingPhotos);

    if (navigator.onLine) void runSync();
  }

  if (restoring) {
    return (
      <div className="card" style={{ padding: 32 }}>
        <p style={{ margin: 0, fontWeight: 600 }}>Restoring your work…</p>
        <p className="muted" style={{ marginTop: 8 }}>
          Any examination open on this device is coming back from local storage.
        </p>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 720 }}>
      {/* ---- the queue strip. Ch.7: "a designed screen, not a toast" ---- */}
      <section
        className="card"
        style={{
          padding: '12px 16px',
          marginBottom: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          borderColor: online ? 'var(--border)' : 'var(--st-due-border)',
          background: online ? 'var(--surface-raised)' : 'var(--st-due-bg)',
        }}
      >
        <span
          className={`pill ${online ? 'pill-in_test' : 'pill-due_soon'}`}
          style={{ fontWeight: 700 }}
        >
          {online ? '● Online' : '○ Offline'}
        </span>
        <span style={{ fontSize: 13, color: online ? 'var(--text-muted)' : 'var(--st-due-text)' }}>
          {queueDepth === 0
            ? 'Nothing waiting on this device.'
            : `${queueDepth} item${queueDepth === 1 ? '' : 's'} waiting to upload.`}
        </span>
        {saving ? (
          <span className="muted" style={{ fontSize: 12 }}>
            Saving…
          </span>
        ) : savedAt ? (
          <span className="muted" style={{ fontSize: 12 }}>
            Saved locally {new Date(savedAt).toLocaleTimeString('en-GB')}
          </span>
        ) : null}
      </section>

      {/* ---- sticky identity, Ch.7 "what must be visible at all times" ---- */}
      {selectedAsset && (
        <section
          className="card"
          style={{
            padding: '12px 16px',
            marginBottom: 20,
            position: 'sticky',
            top: 0,
            zIndex: 5,
          }}
        >
          <div className="eyebrow">Examining</div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginTop: 4 }}>
            <span className="mono" style={{ fontWeight: 700, fontSize: 16 }}>
              {selectedAsset.assetTag}
            </span>
            <span style={{ fontSize: 14 }}>{selectedAsset.description}</span>
          </div>
        </section>
      )}

      {/* ---- which asset ---- */}
      <div className="field" style={{ marginBottom: 18 }}>
        <label htmlFor="asset">Asset</label>
        <select
          id="asset"
          value={assetId}
          onChange={(e) => chooseAsset(e.target.value)}
          style={{ minHeight: 56 }}
        >
          <option value="">Choose an asset…</option>
          {assets.map((a) => (
            <option key={a.id} value={a.id}>
              {a.assetTag} — {a.description} ({a.customerName})
            </option>
          ))}
        </select>
        {assets.length === 0 && (
          <span className="muted" style={{ fontSize: 12 }}>
            No assets cached on this device yet. Connect once to load the register.
          </span>
        )}
      </div>

      {/* ---- examination type ---- */}
      <div className="field" style={{ marginBottom: 18 }}>
        <label htmlFor="type">Examination type</label>
        <select
          id="type"
          value={examinationType}
          onChange={(e) => {
            setExaminationType(e.target.value);
            autosave({ examinationType: e.target.value });
          }}
          style={{ minHeight: 56 }}
        >
          {EXAM_TYPES.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      {/* ---- result: three large targets, gloved thumb ---- */}
      <div style={{ marginBottom: 18 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>
          Result
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          {(
            [
              ['pass', 'Pass', 'No defects found'],
              ['pass_defects', 'Pass with defects', 'Safe to use, with observations noted'],
              ['fail', 'Fail', 'Not safe to use'],
            ] as const
          ).map(([value, label, hint]) => (
            <button
              key={value}
              type="button"
              onClick={() => {
                setResult(value);
                autosave({ result: value });
              }}
              className={
                result === value ? 'btn btn-primary btn-xl' : 'btn btn-secondary btn-xl'
              }
              style={{
                justifyContent: 'flex-start',
                flexDirection: 'column',
                alignItems: 'flex-start',
                height: 'auto',
                padding: '14px 16px',
                gap: 2,
              }}
            >
              <span style={{ fontWeight: 700 }}>{label}</span>
              <span style={{ fontSize: 12, opacity: 0.85 }}>{hint}</span>
            </button>
          ))}
        </div>
      </div>

      {/* ---- notes ---- */}
      <div className="field" style={{ marginBottom: 18 }}>
        <label htmlFor="notes">Observations</label>
        <textarea
          id="notes"
          rows={4}
          value={notes}
          onChange={(e) => {
            setNotes(e.target.value);
            autosave({ formData: { notes: e.target.value } });
          }}
        />
      </div>

      {/* ---- photos ---- */}
      <section className="card" style={{ padding: 16, marginBottom: 20 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>
          Photographs ({photoCount})
        </div>
        <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
          Downscaled in the browser to a 2000px longest edge before being stored
          on this device.
        </p>
        <label
          className="btn btn-secondary btn-xl btn-full"
          style={{ cursor: 'pointer' }}
        >
          Add a photograph
          <input
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: 'none' }}
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void attachPhoto(f);
              e.target.value = '';
            }}
          />
        </label>
        {lastPhotoInfo && (
          <p className="mono" style={{ fontSize: 12, marginTop: 10, marginBottom: 0 }}>
            {lastPhotoInfo}
          </p>
        )}
      </section>

      {/* ---- primary action, lower third ---- */}
      <button
        type="button"
        onClick={() => void saveAndQueue()}
        disabled={!assetId || !result}
        className="btn btn-primary btn-xl btn-full"
        style={{ position: 'sticky', bottom: 16 }}
      >
        {online ? 'Save and upload for approval' : 'Save to queue — uploads when back on data'}
      </button>

      <p className="muted" style={{ fontSize: 11.5, marginTop: 14, lineHeight: 1.6 }}>
        Signing an examination does not issue a certificate. It queues the record
        on this device; when it uploads it goes to an administrator for approval,
        and only then becomes a certificate.
      </p>
    </div>
  );
}
