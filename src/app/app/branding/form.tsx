'use client';

import { useActionState } from 'react';
import { saveBranding, type BrandingState } from './actions';

const EMPTY: BrandingState = {};

export function BrandingForm({
  brand,
  brandInk,
  logoUrl,
  wordmark,
}: {
  brand: string;
  brandInk: string;
  logoUrl: string;
  wordmark: string;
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
