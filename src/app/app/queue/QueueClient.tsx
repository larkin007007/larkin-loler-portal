'use client';

import { useEffect, useState, useCallback } from 'react';
import {
  offlineDb,
  type DraftInspection,
  type QueuedPhoto,
  type SyncLogEntry,
} from '@/lib/offline/db.client';
import { runSync, countPending, onSyncProgress } from '@/lib/offline/sync.client';
import { humanBytes } from '@/lib/offline/photo.client';

/**
 * The upload queue screen.
 *
 * Spec Ch.7: "must show what is pending, what has failed, what the examiner
 * should do about a failure, and a plain statement that work on the device will
 * upload when signal returns."
 *
 * Four sections, in that order: the plain statement, the pending list, the
 * failed list with the action for each, and a collapsed sync log so "it didn't
 * upload" is answerable on the spot rather than by a support call.
 */

type Row = {
  draft: DraftInspection;
  photos: QueuedPhoto[];
};

export function QueueClient() {
  // offlineDb() is browser-only and a client component renders once on the
  // server too, so it is resolved inside effects and callbacks, never here.
  const [online, setOnline] = useState(true);
  const [rows, setRows] = useState<Row[]>([]);
  const [syncedRows, setSyncedRows] = useState<DraftInspection[]>([]);
  const [log, setLog] = useState<SyncLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    const db = offlineDb();
    const drafts = await db.drafts.toArray();
    const photos = await db.photos.toArray();

    const pending = drafts.filter(
      (d) => d.status !== 'synced' && d.status !== 'editing'
    );
    setRows(
      pending
        .sort((a, b) => b.deviceUpdatedAt.localeCompare(a.deviceUpdatedAt))
        .map((draft) => ({
          draft,
          photos: photos.filter((p) => p.draftClientUuid === draft.clientUuid),
        }))
    );

    setSyncedRows(
      drafts
        .filter((d) => d.status === 'synced')
        .sort((a, b) => b.deviceUpdatedAt.localeCompare(a.deviceUpdatedAt))
    );

    setLog((await db.syncLog.orderBy('at').reverse().limit(25).toArray()) ?? []);
    setLoaded(true);
  }, []);

  useEffect(() => {
    setOnline(navigator.onLine);
    void refresh();

    const unsub = onSyncProgress((p) => {
      setBusy(p.running);
      if (p.lastMessage) setMessage(p.lastMessage);
      void refresh();
    });
    const on = () => {
      setOnline(true);
      void refresh();
    };
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);

    return () => {
      unsub();
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, [refresh]);

  async function syncNow() {
    setBusy(true);
    setMessage('Syncing…');
    const p = await runSync();
    setBusy(false);
    setMessage(p.lastMessage);
    await refresh();
  }

  /** Clear a draft that failed for a reason the examiner cannot resolve alone:
   *  it stays in the log but leaves the queue. */
  async function discard(clientUuid: string) {
    const db = offlineDb();
    await db.photos.where('draftClientUuid').equals(clientUuid).delete();
    await db.drafts.delete(clientUuid);
    await refresh();
  }

  async function retry(clientUuid: string) {
    const db = offlineDb();
    await db.drafts.update(clientUuid, { status: 'ready', lastError: null });
    await db.photos.where('draftClientUuid').equals(clientUuid).modify({ status: 'queued' });
    await refresh();
    void syncNow();
  }

  const pendingCount = rows.filter((r) => r.draft.status !== 'failed').length;
  const failedCount = rows.filter((r) => r.draft.status === 'failed').length;

  if (!loaded) {
    return (
      <div className="card" style={{ padding: 32 }}>
        <p style={{ margin: 0, fontWeight: 600 }}>Reading this device…</p>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 860 }}>
      {/* ---- the plain statement Ch.7 requires ---------------------- */}
      <section
        className="card"
        style={{
          padding: 16,
          marginBottom: 20,
          background: online ? 'var(--surface-raised)' : 'var(--st-due-bg)',
          borderColor: online ? 'var(--border)' : 'var(--st-due-border)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
          <span className={`pill ${online ? 'pill-in_test' : 'pill-due_soon'}`}>
            {online ? '● Online' : '○ Offline'}
          </span>
          <span
            style={{
              fontSize: 14,
              color: online ? 'var(--text)' : 'var(--st-due-text)',
              fontWeight: 500,
            }}
          >
            Work saved on this device uploads by itself when the signal returns.
            Nothing is lost if you close the app.
          </span>
        </div>
        <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'center' }}>
          <button
            className="btn btn-primary"
            onClick={() => void syncNow()}
            disabled={busy || !online}
            style={{ height: 44 }}
          >
            {busy ? 'Syncing…' : 'Sync now'}
          </button>
          <span className="muted" style={{ fontSize: 12 }}>
            {pendingCount} pending · {failedCount} failed
            {message ? ` · ${message}` : ''}
          </span>
        </div>
      </section>

      {/* ---- pending ------------------------------------------------- */}
      <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 10px' }}>
        Waiting to upload
      </h2>
      {rows.filter((r) => r.draft.status !== 'failed').length === 0 ? (
        <div className="card" style={{ padding: 28, marginBottom: 26 }}>
          <p style={{ margin: 0, fontWeight: 600 }}>Nothing waiting.</p>
          <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
            Examinations captured on this device and not yet uploaded will appear here.
          </p>
        </div>
      ) : (
        <div className="card" style={{ overflow: 'hidden', marginBottom: 26 }}>
          <table className="data">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Result</th>
                <th>Photographs</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {rows
                .filter((r) => r.draft.status !== 'failed')
                .map(({ draft, photos }) => (
                  <tr key={draft.clientUuid}>
                    <td>
                      <div className="mono" style={{ fontWeight: 700 }}>
                        {draft.assetTag || '—'}
                      </div>
                      <div className="muted" style={{ fontSize: 12 }}>
                        {draft.description}
                      </div>
                    </td>
                    <td>{draft.result.replace(/_/g, ' ') || '—'}</td>
                    <td>
                      {photos.length === 0 ? (
                        <span className="muted">none</span>
                      ) : (
                        <span className="mono" style={{ fontSize: 12 }}>
                          {photos.filter((p) => p.status === 'uploaded').length} of{' '}
                          {photos.length} uploaded ·{' '}
                          {humanBytes(photos.reduce((n, p) => n + p.bytes, 0))}
                        </span>
                      )}
                    </td>
                    <td>
                      <span className="pill pill-due_soon">
                        {draft.status === 'syncing' ? 'uploading' : 'pending'}
                      </span>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}

      {/* ---- failed, with the action for each ------------------------ */}
      {failedCount > 0 && (
        <>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 10px' }}>
            Needs attention
          </h2>
          <div style={{ display: 'grid', gap: 12, marginBottom: 26 }}>
            {rows
              .filter((r) => r.draft.status === 'failed')
              .map(({ draft }) => (
                <div
                  key={draft.clientUuid}
                  className="card"
                  style={{
                    padding: 16,
                    borderColor: 'var(--st-overdue-border)',
                    background: 'var(--st-overdue-bg)',
                    color: 'var(--st-overdue-text)',
                  }}
                >
                  <div className="mono" style={{ fontWeight: 700 }}>
                    {draft.assetTag || 'Unknown asset'}
                  </div>
                  <p style={{ margin: '6px 0 12px', fontSize: 13, lineHeight: 1.5 }}>
                    {draft.lastError ?? 'The upload was refused and the reason was not recorded.'}
                  </p>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button
                      className="btn btn-secondary"
                      onClick={() => void retry(draft.clientUuid)}
                      style={{ height: 40 }}
                    >
                      Try again
                    </button>
                    <button
                      className="btn btn-secondary"
                      onClick={() => void discard(draft.clientUuid)}
                      style={{ height: 40 }}
                    >
                      Discard this draft
                    </button>
                  </div>
                </div>
              ))}
          </div>
        </>
      )}

      {/* ---- uploaded ------------------------------------------------- */}
      {syncedRows.length > 0 && (
        <>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 10px' }}>
            Uploaded from this device
          </h2>
          <div className="card" style={{ overflow: 'hidden', marginBottom: 26 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Result</th>
                  <th>Certificate</th>
                </tr>
              </thead>
              <tbody>
                {syncedRows.map((d) => (
                  <tr key={d.clientUuid}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {d.assetTag || '—'}
                    </td>
                    <td>{d.result.replace(/_/g, ' ')}</td>
                    <td>
                      <span
                        className={`pill ${
                          d.certificateState === 'issued' ? 'pill-in_test' : 'pill-due_soon'
                        }`}
                      >
                        {(d.certificateState ?? 'awaiting approval').replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {/* ---- sync log: "it didn't upload" ---------------------------- */}
      {log.length > 0 && (
        <details className="card" style={{ padding: 16 }}>
          <summary
            style={{
              cursor: 'pointer',
              fontWeight: 700,
              fontSize: 14,
              minHeight: 32,
              display: 'flex',
              alignItems: 'center',
            }}
          >
            Sync log ({log.length})
          </summary>
          <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
            {log.map((l) => (
              <div
                key={l.id}
                style={{
                  fontSize: 12,
                  fontFamily: 'var(--font-mono)',
                  color: l.outcome === 'failed' ? 'var(--danger)' : 'var(--text-muted)',
                }}
              >
                {new Date(l.at).toLocaleString('en-GB')} · {l.kind} · {l.outcome} ·{' '}
                {l.detail}
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}
