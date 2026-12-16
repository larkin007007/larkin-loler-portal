'use client';

import { useActionState } from 'react';
import { uploadDocument, type DocumentState } from './actions';

const EMPTY: DocumentState = {};

export function UploadDocumentForm({
  assets,
  defaultAssetId,
}: {
  assets: { id: string; asset_tag: string; description: string }[];
  defaultAssetId?: string;
}) {
  const [state, action, pending] = useActionState<DocumentState, FormData>(
    uploadDocument,
    EMPTY
  );

  if (assets.length === 0) {
    return (
      <p className="muted" style={{ margin: 0 }}>
        There are no assets in this organisation yet, so there is nothing to
        attach a document to.
      </p>
    );
  }

  return (
    <form action={action}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
          gap: 14,
        }}
      >
        <div className="field">
          <label htmlFor="d-asset">Asset</label>
          <select
            id="d-asset"
            name="assetId"
            required
            defaultValue={defaultAssetId ?? ''}
            disabled={pending}
          >
            <option value="">— choose —</option>
            {assets.map((a) => (
              <option key={a.id} value={a.id}>
                {a.asset_tag} — {a.description}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="d-type">Document type</label>
          <select id="d-type" name="documentType" required disabled={pending}>
            <option value="manual">Manual</option>
            <option value="sds">Safety data sheet</option>
            <option value="certificate">Certificate (historic)</option>
            <option value="other">Other</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="d-revision">Revision (optional)</label>
          <input
            id="d-revision"
            name="revision"
            disabled={pending}
            placeholder="e.g. Rev C"
          />
        </div>

        <div className="field">
          <label htmlFor="d-revdate">Revision date (optional)</label>
          <input id="d-revdate" name="revisionDate" type="date" disabled={pending} />
        </div>

        <div className="field">
          <label htmlFor="d-review">Review due (optional)</label>
          <input id="d-review" name="reviewDueAt" type="date" disabled={pending} />
        </div>

        <div className="field">
          <label htmlFor="d-vis">Who may see it</label>
          <select id="d-vis" name="visibility" defaultValue="internal" disabled={pending}>
            <option value="internal">Staff only</option>
            <option value="customer">Customer can download</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="d-file">File (PDF, JPEG, PNG, Office — 20 MB max)</label>
          <input
            id="d-file"
            name="file"
            type="file"
            required
            disabled={pending}
            accept=".pdf,.jpg,.jpeg,.png,.doc,.docx,.xls,.xlsx"
          />
        </div>
      </div>

      <p className="muted" style={{ marginTop: 10, fontSize: 12 }}>
        The file is stored in the object store and only its checksum and size are
        recorded. Uploading a revised manual creates a new document — the
        previous one is kept.
      </p>

      <button className="btn btn-primary" style={{ marginTop: 14 }} disabled={pending}>
        {pending ? 'Uploading…' : 'Upload document'}
      </button>

      {state.error && (
        <div className="banner" role="alert" style={{ marginTop: 12 }}>
          {state.error}
        </div>
      )}
      {state.ok && (
        <div
          className="card"
          style={{
            padding: '10px 14px',
            marginTop: 12,
            borderLeft: '4px solid var(--st-in-text, #0a7a45)',
          }}
        >
          {state.ok}
        </div>
      )}
    </form>
  );
}
