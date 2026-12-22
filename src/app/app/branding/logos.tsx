'use client';

import { useActionState } from 'react';
import {
  uploadCertificateLogo,
  removeCertificateLogo,
  type LogoState,
} from './logo-actions';

const EMPTY: LogoState = {};

/**
 * The two logos printed on the certificate, with their upload controls.
 *
 * Two slots, deliberately separate:
 *
 *   certificate   the company mark — top RIGHT of the report of thorough
 *                 examination.
 *   leea          the LEEA membership mark — top LEFT. It is not the
 *                 company's to design; it is the body's, which is exactly why
 *                 it has to be an upload and not a colour field.
 *
 * Each slot shows what is currently on file, or says plainly that the drawn
 * fallback will be used. A missing logo is not an error — the certificate
 * falls back to the mark it drew before logos could be uploaded.
 */
function Slot({
  slot,
  title,
  note,
  hasLogo,
  aspect,
}: {
  slot: 'certificate' | 'leea';
  title: string;
  note: string;
  hasLogo: boolean;
  aspect: string;
}) {
  const [upState, uploadAction, uploadPending] = useActionState<LogoState, FormData>(
    uploadCertificateLogo,
    EMPTY
  );
  const [rmState, removeAction, removePending] = useActionState<LogoState, FormData>(
    removeCertificateLogo,
    EMPTY
  );

  const error = upState.error || rmState.error;
  const ok = upState.ok || rmState.ok;

  return (
    <div className="card" style={{ padding: 16, display: 'grid', gap: 12 }}>
      <div>
        <div style={{ fontWeight: 700, fontSize: 14 }}>{title}</div>
        <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
          {note}
        </div>
      </div>

      <div
        style={{
          height: 96,
          display: 'grid',
          placeItems: 'center',
          background: 'var(--surface-2, var(--surface))',
          border: '1px solid var(--border)',
          borderRadius: 6,
          padding: 8,
        }}
      >
        {hasLogo ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={`/api/branding/logo?slot=${slot}`}
            alt={title}
            style={{ maxWidth: '100%', maxHeight: 80, objectFit: 'contain' }}
          />
        ) : (
          <span className="muted" style={{ fontSize: 12, textAlign: 'center' }}>
            Not uploaded — the plain drawn mark is used.
          </span>
        )}
      </div>

      <form action={uploadAction} encType="multipart/form-data">
        <input type="hidden" name="slot" value={slot} />
        <div className="field">
          <label htmlFor={`logo-${slot}`}>
            {hasLogo ? 'Replace image' : 'Choose image'}
          </label>
          <input
            id={`logo-${slot}`}
            type="file"
            name="logo_file"
            accept="image/png,image/jpeg"
            disabled={uploadPending}
          />
        </div>
        <button
          className="btn btn-primary"
          type="submit"
          disabled={uploadPending}
          style={{ marginTop: 10, fontSize: 13 }}
        >
          {uploadPending ? 'Saving…' : hasLogo ? 'Replace logo' : 'Upload logo'}
        </button>
      </form>

      {hasLogo && (
        <form action={removeAction}>
          <input type="hidden" name="slot" value={slot} />
          <button
            className="btn btn-secondary"
            type="submit"
            disabled={removePending}
            style={{ fontSize: 13 }}
          >
            {removePending ? 'Removing…' : 'Remove logo'}
          </button>
        </form>
      )}

      <p className="muted" style={{ fontSize: 11.5, margin: 0 }}>
        PNG or JPEG, up to 4 MB. {aspect} — it is fitted into the box without
        being stretched.
      </p>

      {error && (
        <div className="banner" role="alert">
          {error}
        </div>
      )}
      {ok && (
        <div
          style={{
            padding: '8px 12px',
            borderLeft: '4px solid var(--st-intest-border)',
            fontSize: 12.5,
          }}
        >
          {ok}
        </div>
      )}
    </div>
  );
}

export function CertificateLogos({
  hasCertificateLogo,
  hasLeeaLogo,
}: {
  hasCertificateLogo: boolean;
  hasLeeaLogo: boolean;
}) {
  return (
    <div className="card" style={{ padding: 20, marginBottom: 20 }}>
      <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px' }}>
        Certificate logos
      </h2>
      <p className="muted" style={{ margin: '0 0 16px', fontSize: 13 }}>
        These two images are printed in the header of every report of thorough
        examination you issue. Until you upload them the certificate draws a
        plain mark instead.
      </p>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
          gap: 16,
        }}
      >
        <Slot
          slot="certificate"
          title="Company logo"
          note="Top right of the certificate. Your own mark, with the company name."
          hasLogo={hasCertificateLogo}
          aspect="About 130 × 40 pt on the page — a wide, short image works best"
        />
        <Slot
          slot="leea"
          title="LEEA logo"
          note="Top left of the certificate. The LEEA membership mark."
          hasLogo={hasLeeaLogo}
          aspect="About 64 × 44 pt on the page — a squarer image works best"
        />
      </div>
    </div>
  );
}
