'use client';

import { useActionState } from 'react';
import { saveAppearance, type AppearanceState } from './actions';

const EMPTY: AppearanceState = {};

const THEME_CARDS: { value: string; label: string; note: string; swatch: string[] }[] = [
  {
    value: 'paper',
    label: 'Paper',
    note: 'Warm off-white. The default for the office.',
    swatch: ['#f3f1ed', '#ffffff', '#1b1a18'],
  },
  {
    value: 'workshop',
    label: 'Workshop',
    note: 'Dark. Long sessions on a big screen.',
    swatch: ['#121315', '#1b1c1f', '#eeece8'],
  },
  {
    value: 'hivis',
    label: 'Hi-vis',
    note: 'Yellow ground, black ink, thick rules. For outdoors in daylight.',
    swatch: ['#ffe600', '#000000', '#ffffff'],
  },
];

export function AppearanceForm({
  theme,
  density,
}: {
  theme: string;
  density: string;
}) {
  const [state, action, pending] = useActionState<AppearanceState, FormData>(
    saveAppearance,
    EMPTY
  );

  return (
    <form action={action}>
      <fieldset style={{ border: 0, padding: 0, margin: '0 0 20px' }}>
        <legend style={{ fontSize: 14, fontWeight: 600, marginBottom: 10 }}>
          Theme
        </legend>

        <div style={{ display: 'grid', gap: 10 }}>
          {THEME_CARDS.map((t) => (
            <label
              key={t.value}
              className="card"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 14,
                padding: '12px 14px',
                cursor: pending ? 'default' : 'pointer',
              }}
            >
              <input
                type="radio"
                name="theme"
                value={t.value}
                defaultChecked={theme === t.value}
                disabled={pending}
                style={{ width: 18, height: 18, accentColor: 'var(--accent)', flex: 'none' }}
              />
              <span style={{ display: 'flex', gap: 3, flex: 'none' }} aria-hidden>
                {t.swatch.map((c) => (
                  <span
                    key={c}
                    style={{
                      width: 16,
                      height: 28,
                      background: c,
                      border: '1px solid var(--border-strong)',
                      borderRadius: 3,
                    }}
                  />
                ))}
              </span>
              <span>
                <span style={{ fontWeight: 600, display: 'block' }}>{t.label}</span>
                <span className="muted" style={{ fontSize: 12.5 }}>
                  {t.note}
                </span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <div className="field" style={{ marginBottom: 18, maxWidth: 320 }}>
        <label htmlFor="ap-density">Row density</label>
        <select id="ap-density" name="density" defaultValue={density} disabled={pending}>
          <option value="comfortable">Comfortable</option>
          <option value="compact">Compact</option>
        </select>
      </div>

      <button className="btn btn-primary" disabled={pending}>
        {pending ? 'Saving…' : 'Save'}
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
