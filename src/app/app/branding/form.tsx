'use client';

import { useActionState } from 'react';
import { saveBranding, type BrandingState } from './actions';

const EMPTY: BrandingState = {};

export function BrandingForm({
  brand,
  brandInk,
  logoUrl,
  wordmark,
  certFooter,
  reportPrefix,
  reportStart,
}: {
  brand: string;
  brandInk: string;
  logoUrl: string;
  wordmark: string;
  certFooter: string;
  reportPrefix: string;
  reportStart: string;
}) {
  const [state, action, pending] = useActionState<BrandingState, FormData>(
    saveBranding,
    EMPTY
  );

  return (
    <form action={action}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
          gap: 14,
        }}
      >
        <div className="field">
          <label htmlFor="br-colour">Brand colour</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="color"
              id="br-colour"
              name="brand"
              defaultValue={brand}
              disabled={pending}
              style={{ width: 54, height: 40, padding: 2, flex: 'none' }}
            />
            <input
              aria-label="Brand colour as hex"
              name="brand"
              defaultValue={brand}
              pattern="#[0-9a-fA-F]{3,8}"
              title="Hex, e.g. #e3000f"
              disabled={pending}
              className="mono"
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="br-ink">Text on the brand colour</label>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="color"
              id="br-ink"
              name="brand_ink"
              defaultValue={brandInk}
              disabled={pending}
              style={{ width: 54, height: 40, padding: 2, flex: 'none' }}
            />
            <input
              aria-label="Text colour as hex"
              name="brand_ink"
              defaultValue={brandInk}
              pattern="#[0-9a-fA-F]{3,8}"
              disabled={pending}
              className="mono"
            />
          </div>
        </div>

        <div className="field">
          <label htmlFor="br-logo">Logo path</label>
          <input
            id="br-logo"
            name="logo_url"
            defaultValue={logoUrl}
            placeholder="/brand-logo.jpg"
            disabled={pending}
            className="mono"
          />
        </div>

        <div className="field">
          <label htmlFor="br-wordmark">Wordmark</label>
          <input
            id="br-wordmark"
            name="wordmark"
            defaultValue={wordmark}
            placeholder="Larkin Eng Services Ltd"
            disabled={pending}
          />
        </div>

        {/* THE REPORT NUMBER'S PREFIX AND FLOOR.

            The report number printed in the top-right box of the form is
            issued by the portal, not typed by the examiner (Larkin, 22 Dec
            2026: "Q4 portal generated"). It reads <PREFIX><six digits>/1 —
            LET010023/1 on the issued example — so the tenant's own prefix
            goes here, and the start number lets an inspection body arriving
            from paper carry on from its old book instead of beginning again
            at 000001. */}
        <div className="field">
          <label htmlFor="br-report-prefix">Report number prefix</label>
          <input
            id="br-report-prefix"
            name="report_prefix"
            defaultValue={reportPrefix}
            placeholder="LET"
            maxLength={8}
            pattern="[A-Za-z]{0,8}"
            title="Letters only, e.g. LET"
            disabled={pending}
            className="mono"
          />
        </div>

        <div className="field">
          <label htmlFor="br-report-start">Report number starts at</label>
          <input
            id="br-report-start"
            name="report_start"
            type="number"
            min={1}
            max={999999}
            defaultValue={reportStart}
            placeholder="1"
            disabled={pending}
            className="mono"
          />
        </div>

        {/* The line at the foot of the report of thorough examination:
            "Name and address of employer or persons making and authenticating
            this report: Larkin Eng Services Limited, Walney Road, ,
            Barrow-In-Furness, Cumbria, LA14 5UY, United Kingdom".
            It is the organisation's own postal address, and it is the same on
            every certificate they issue, so it is set once here rather than
            typed on each examination. */}
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label htmlFor="br-cert-footer">Certificate footer address</label>
          <textarea
            id="br-cert-footer"
            name="cert_footer"
            rows={2}
            defaultValue={certFooter}
            placeholder="Larkin Eng Services Limited, Walney Road, Barrow-In-Furness, Cumbria, LA14 5UY, United Kingdom"
            disabled={pending}
          />
        </div>
      </div>

      <button
        className="btn btn-primary"
        style={{ marginTop: 14 }}
        disabled={pending}
      >
        {pending ? 'Saving…' : 'Save branding'}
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
            borderLeft: '4px solid var(--st-intest-border)',
          }}
        >
          {state.ok}
        </div>
      )}
    </form>
  );
}
