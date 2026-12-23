'use client';

import { useActionState, useState, useTransition } from 'react';
import {
  createAsset,
  rotatePublicToken,
  updateAsset,
  uploadAssetPhoto,
  type AssetState,
} from './actions';
import { PhotoPicker } from './photo-picker';
import { looksLikePlant } from '@/lib/plant';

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
  // The two fields that decide whether this machine is plant, mirrored into
  // state only so the three plant attributes below can appear and disappear as
  // the class is typed. The values themselves still post from the inputs.
  const [equipmentClass, setEquipmentClass] = useState('');
  const [category, setCategory] = useState('');
  // The photograph is resized in the browser and then rides along in the same
  // submission as the asset, so one round trip records the kit and its picture.
  // The thumbnail travels with it — same bitmap, same moment, ~10 KB.
  const [photo, setPhoto] = useState<File | null>(null);
  const [thumb, setThumb] = useState<File | null>(null);

  const busy = pending || submitting;
  const visibleSites = sites.filter((s) => s.customer_id === customerId);
  const isPlant = looksLikePlant(equipmentClass, category);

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

        {/* THE ORDER IS LARKIN'S OWN LIST (21 Dec 2026): "Customer, Customer
            Full Address, Manufacturer, Asset tag, Description, Site, Serial
            number, Category, Equipment class, SWL (kg), YOM, details, Notes,
            Last examined, Next due". A form laid out in a different order from
            the one the person reading a paper record is working down is a form
            that gets filled in wrong. Customer full address is on the customer
            record; last examined and next due are set by the examination and
            shown on the asset page, not typed here. */}

        <div className="field">
          <label htmlFor="a-manufacturer">Manufacturer (optional)</label>
          <input
            id="a-manufacturer"
            name="manufacturer"
            disabled={busy}
            placeholder="e.g. Linde"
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
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="a-class">Equipment class (optional)</label>
          <input
            id="a-class"
            name="equipmentClass"
            disabled={busy}
            placeholder="e.g. FLT"
            value={equipmentClass}
            onChange={(e) => setEquipmentClass(e.target.value)}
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

        <div className="field">
          <label htmlFor="a-yom">Year of manufacture (optional)</label>
          <input
            id="a-yom"
            name="yearOfManufacture"
            type="number"
            min={1900}
            max={2100}
            disabled={busy}
            placeholder="e.g. 2019"
          />
        </div>

        {/* THE THREE PLANT ATTRIBUTES (Larkin, 22 Dec 2026). Only offered when
            the equipment class or category says this machine is plant — see
            lib/plant.ts. They are attributes of the machine rather than of any
            one examination, so the examiner does not retype them every visit. */}
        {isPlant && (
          <>
            <div className="field">
              <label htmlFor="a-model">Model (optional)</label>
              <input
                id="a-model"
                name="model"
                disabled={busy}
                placeholder="e.g. 8FBE25"
              />
            </div>

            <div className="field">
              <label htmlFor="a-mast">Mast configuration (optional)</label>
              <input
                id="a-mast"
                name="mastConfiguration"
                disabled={busy}
                placeholder="e.g. 2-stage duplex"
              />
            </div>

            <div className="field">
              <label htmlFor="a-reach">Reach, mm (optional)</label>
              <input
                id="a-reach"
                name="reachMm"
                type="number"
                min={1}
                disabled={busy}
                placeholder="e.g. 4000"
              />
            </div>
          </>
        )}
      </div>

      {/* `details` and `notes` are long text, so they run full width under the
          grid rather than sitting in a 200px column. details is what the
          customer's report prints in the "Description and Identification of the
          equipment" box; notes is internal and never printed. */}
      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="a-details">Details (optional)</label>
        <textarea
          id="a-details"
          name="details"
          rows={2}
          disabled={busy}
          placeholder="e.g. Lifting Clutch, 2500kg, asset serial C21C116"
        />
        <span className="muted" style={{ fontSize: 11 }}>
          Printed on the report of thorough examination under &ldquo;Description
          and Identification of the equipment&rdquo;.
        </span>
      </div>

      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="a-notes">Notes (optional)</label>
        <textarea
          id="a-notes"
          name="notes"
          rows={2}
          disabled={busy}
          placeholder="Internal notes — never printed on a certificate"
        />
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


/**
 * Edit an existing asset's details — administrator only, and only the fields
 * that are facts about the equipment.
 *
 * Asked for by Larkin, 21 Dec 2026 with the fifteen-field list. The register
 * already had assets on it created before manufacturer, YOM, details and notes
 * existed; without this form those columns could never be filled in except from
 * a database console.
 *
 * NOT ON THIS FORM, ON PURPOSE:
 *
 *   last examined / next due   derived by the examination when it is approved
 *   customer                   moving an asset between customers would rewrite
 *                              history — that is a different operation
 *   status                     derived
 *
 * Everything here is a fact about the machine that a person can read off its
 * data plate.
 */
export function EditAssetForm({
  asset,
  sites,
}: {
  asset: {
    id: string;
    asset_tag: string;
    description: string;
    serial_number: string | null;
    manufacturer: string | null;
    category: string | null;
    equipment_class: string | null;
    swl_kg: number | null;
    year_of_manufacture: number | null;
    details: string | null;
    notes: string | null;
    site_id: string | null;
    /* the three plant attributes (migration 023) */
    model: string | null;
    mast_configuration: string | null;
    reach_mm: number | null;
  };
  sites: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<AssetState, FormData>(
    updateAsset,
    EMPTY
  );
  const [open, setOpen] = useState(false);
  // The class and category decide whether the plant attributes are offered, so
  // they are mirrored here as the administrator edits them.
  const [cls, setCls] = useState(asset.equipment_class ?? '');
  const [cat, setCat] = useState(asset.category ?? '');
  const isPlant = looksLikePlant(cls, cat);

  if (!open) {
    return (
      <div>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 30, fontSize: 12 }}
          onClick={() => setOpen(true)}
        >
          Edit details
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
    <form action={action} style={{ marginTop: 4 }}>
      <input type="hidden" name="id" value={asset.id} />
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
          gap: 14,
        }}
      >
        <div className="field">
          <label htmlFor="e-tag">Asset tag</label>
          <input
            id="e-tag"
            name="assetTag"
            required
            maxLength={64}
            defaultValue={asset.asset_tag}
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="e-desc">Description</label>
          <input
            id="e-desc"
            name="description"
            required
            defaultValue={asset.description}
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="e-site">Site</label>
          <select
            id="e-site"
            name="siteId"
            defaultValue={asset.site_id ?? ''}
            disabled={pending}
          >
            <option value="">— none —</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="e-make">Manufacturer</label>
          <input
            id="e-make"
            name="manufacturer"
            defaultValue={asset.manufacturer ?? ''}
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="e-serial">Serial number</label>
          <input
            id="e-serial"
            name="serialNumber"
            defaultValue={asset.serial_number ?? ''}
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="e-cat">Category</label>
          <input
            id="e-cat"
            name="category"
            defaultValue={asset.category ?? ''}
            disabled={pending}
            value={cat}
            onChange={(e) => setCat(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="e-class">Equipment class</label>
          <input
            id="e-class"
            name="equipmentClass"
            defaultValue={asset.equipment_class ?? ''}
            disabled={pending}
            value={cls}
            onChange={(e) => setCls(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="e-swl">SWL (kg)</label>
          <input
            id="e-swl"
            name="swlKg"
            type="number"
            min={1}
            defaultValue={asset.swl_kg ?? ''}
            disabled={pending}
          />
        </div>
        <div className="field">
          <label htmlFor="e-yom">YOM</label>
          <input
            id="e-yom"
            name="yearOfManufacture"
            type="number"
            min={1900}
            max={2100}
            defaultValue={asset.year_of_manufacture ?? ''}
            disabled={pending}
          />
        </div>
        {/* The three plant attributes (migration 023). Same rule as the create
            form: only offered for plant. */}
        {isPlant && (
          <>
            <div className="field">
              <label htmlFor="e-model">Model</label>
              <input
                id="e-model"
                name="model"
                defaultValue={asset.model ?? ''}
                disabled={pending}
              />
            </div>
            <div className="field">
              <label htmlFor="e-mast">Mast configuration</label>
              <input
                id="e-mast"
                name="mastConfiguration"
                defaultValue={asset.mast_configuration ?? ''}
                disabled={pending}
              />
            </div>
            <div className="field">
              <label htmlFor="e-reach">Reach (mm)</label>
              <input
                id="e-reach"
                name="reachMm"
                type="number"
                min={1}
                defaultValue={asset.reach_mm ?? ''}
                disabled={pending}
              />
            </div>
          </>
        )}
      </div>

      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="e-details">Details</label>
        <textarea
          id="e-details"
          name="details"
          rows={2}
          defaultValue={asset.details ?? ''}
          disabled={pending}
        />
        <span className="muted" style={{ fontSize: 11 }}>
          Printed on the report of thorough examination.
        </span>
      </div>

      <div className="field" style={{ marginTop: 14 }}>
        <label htmlFor="e-notes">Notes</label>
        <textarea
          id="e-notes"
          name="notes"
          rows={2}
          defaultValue={asset.notes ?? ''}
          disabled={pending}
        />
        <span className="muted" style={{ fontSize: 11 }}>
          Internal — never printed on a certificate.
        </span>
      </div>

      <div style={{ display: 'flex', gap: 10, marginTop: 14 }}>
        <button className="btn btn-primary" disabled={pending}>
          {pending ? 'Saving…' : 'Save details'}
        </button>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={pending}
          onClick={() => setOpen(false)}
        >
          Cancel
        </button>
      </div>
      <Message state={state} />
    </form>
  );
}
