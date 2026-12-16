'use client';

import { useActionState, useState, useTransition } from 'react';
import { createAsset, rotatePublicToken, uploadAssetPhoto, type AssetState } from './actions';
import { PhotoPicker } from './photo-picker';

const EMPTY: AssetState = {};

function Message({ state }: { state: AssetState }) {
  if (state.error) {
    return (
      <div className="banner" role="alert" style={{ marginTop: 12 }}>
        {state.error}
      </div>
    );
  }
  if (state.ok) {
    return (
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
    );
  }
  return null;
}

/**
 * Add an asset.
 *
 * The customer is chosen first because a site belongs to a customer: the site
 * list has to narrow to the customer's own sites, so the two fields are not
 * independent. That is why this is a client component at all — everything else
 * in the form is a plain field.
 */
export function CreateAssetForm({
  customers,
  sites,
}: {
  customers: { id: string; name: string }[];
  sites: { id: string; name: string; customer_id: string }[];
}) {
  const [state, dispatch, pending] = useActionState<AssetState, FormData>(
    createAsset,
    EMPTY
  );
  const [submitting, startTransition] = useTransition();
  const [customerId, setCustomerId] = useState('');
  // The photograph is resized in the browser and then rides along in the same
  // submission as the asset, so one round trip records the kit and its picture.
  // The thumbnail travels with it — same bitmap, same moment, ~10 KB.
  const [photo, setPhoto] = useState<File | null>(null);
  const [thumb, setThumb] = useState<File | null>(null);

  const busy = pending || submitting;
  const visibleSites = sites.filter((s) => s.customer_id === customerId);

  // A file input cannot be given a File programmatically in a way that survives
  // every mobile browser, so the FormData is built here instead: the fields the
  // form owns are read from the DOM and the processed photo is appended.
  function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    if (photo) fd.set('photo', photo);
    if (thumb) fd.set('photoThumb', thumb);
    startTransition(() => dispatch(fd));
  }

  if (customers.length === 0) {
    return (
      <div className="card" style={{ padding: 20 }}>
        <p style={{ margin: 0, fontWeight: 600 }}>No customers yet.</p>
        <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
          Equipment belongs to a customer, so add one on the Customers screen
          first.
        </p>
      </div>
    );
  }

  return (
    <form onSubmit={submit}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 14,
        }}
      >
        <div className="field">
          <label htmlFor="a-customer">Customer</label>
          <select
            id="a-customer"
            name="customerId"
            required
            disabled={busy}
            value={customerId}
            onChange={(e) => setCustomerId(e.target.value)}
          >
            <option value="">— choose —</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="a-site">Site (optional)</label>
          <select
            id="a-site"
            name="siteId"
            disabled={busy || !customerId || visibleSites.length === 0}
          >
            <option value="">
              {customerId && visibleSites.length === 0
                ? '— this customer has no sites —'
                : '— none —'}
            </option>
            {visibleSites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="a-tag">Asset tag</label>
          <input
            id="a-tag"
            name="assetTag"
            required
            maxLength={64}
            disabled={busy}
            placeholder="e.g. FLT-002"
          />
        </div>

        <div className="field">
          <label htmlFor="a-description">Description</label>
          <input
            id="a-description"
            name="description"
            required
            disabled={busy}
            placeholder="e.g. Forklift truck, 2.5t"
          />
        </div>

        <div className="field">
          <label htmlFor="a-serial">Serial number (optional)</label>
          <input id="a-serial" name="serialNumber" disabled={busy} />
        </div>

        <div className="field">
          <label htmlFor="a-category">Category (optional)</label>
          <input
            id="a-category"
            name="category"
            disabled={busy}
            placeholder="e.g. lifting accessory"
          />
        </div>

        <div className="field">
          <label htmlFor="a-class">Equipment class (optional)</label>
          <input
            id="a-class"
            name="equipmentClass"
            disabled={busy}
            placeholder="e.g. FLT"
          />
        </div>

        <div className="field">
          <label htmlFor="a-swl">Safe working load, kg (optional)</label>
          <input
            id="a-swl"
            name="swlKg"
            type="number"
            min={1}
            disabled={busy}
          />
        </div>
      </div>

      <div style={{ marginTop: 14, maxWidth: 520 }}>
        <PhotoPicker
          onPick={(f, t) => {
            setPhoto(f);
            setThumb(t);
          }}
          disabled={busy}
          hint="Shown on the register, the asset page and — unless this customer is opted out — the public label page, so anyone scanning the label can see they have the right machine. It is an identification picture only: a defect photograph is never shown publicly."
        />
      </div>

      <p className="muted" style={{ marginTop: 10, fontSize: 12 }}>
        A public link (QR / NFC) is created automatically with the asset. You
        can print its label or program a tag from the Labels screen at any time.
      </p>

      <button
        className="btn btn-primary"
        style={{ marginTop: 14 }}
        disabled={busy}
      >
        {busy ? 'Adding…' : 'Add asset'}
      </button>
      <Message state={state} />
    </form>
  );
}

/**
 * Add or replace the identification photograph on an asset that already exists.
 *
 * Larkin, 17 Dec 2026: "add Larkin Testing's assets to show photos." The upload
 * action and the store were already written for the add-asset form, but nothing
 * called them from an existing asset — so an asset created without a photograph
 * could never get one, and the register, the label sheet and the public label
 * page all showed a placeholder for ever.
 *
 * Same picker as the add-asset form, same browser resize, same thumbnail. The
 * only difference is the destination: an owned asset rather than one being
 * created in the same request.
 */
export function AddPhotoForm({
  assetId,
  hasPhoto,
}: {
  assetId: string;
  hasPhoto: boolean;
}) {
  const [state, dispatch, pending] = useActionState<AssetState, FormData>(
    uploadAssetPhoto,
    EMPTY
  );
  const [photo, setPhoto] = useState<File | null>(null);
  const [thumb, setThumb] = useState<File | null>(null);
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 30, fontSize: 12 }}
          onClick={() => setOpen(true)}
        >
          {hasPhoto ? 'Replace photograph' : 'Add a photograph'}
        </button>
        {state.ok && (
          <span
            role="status"
            style={{ marginLeft: 10, fontSize: 12, color: 'var(--st-intest-text)' }}
          >
            {state.ok}
          </span>
        )}
      </div>
    );
  }

  return (
    <form
      action={(fd) => {
        fd.set('assetId', assetId);
        if (photo) fd.set('photo', photo);
        if (thumb) fd.set('photoThumb', thumb);
        dispatch(fd);
      }}
      style={{ maxWidth: 520 }}
    >
      <PhotoPicker
        onPick={(f, t) => {
          setPhoto(f);
          setThumb(t);
        }}
        disabled={pending}
        hint="This picture appears on the register, the asset page and — unless this customer is opted out — the public label page. It is an identification picture only: a defect photograph is never shown publicly."
      />
      <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>
        <button
          type="submit"
          className="btn btn-primary"
          disabled={pending || !photo}
        >
          {pending ? 'Saving…' : 'Save photograph'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={pending}
          onClick={() => {
            setPhoto(null);
            setThumb(null);
            setOpen(false);
          }}
        >
          Cancel
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}

/** Rotate the public link. Administrator only. */
export function RotateTokenButton({ id }: { id: string }) {
  const [state, action, pending] = useActionState<AssetState, FormData>(
    rotatePublicToken,
    EMPTY
  );

  return (
    <form action={action}>
      <input type="hidden" name="id" value={id} />
      <button
        className="btn btn-secondary"
        style={{ height: 30, fontSize: 12 }}
        disabled={pending}
      >
        {pending ? '…' : 'Issue a new link'}
      </button>
      <Message state={state} />
    </form>
  );
}
