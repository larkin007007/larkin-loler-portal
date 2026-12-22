'use client';

import { useActionState, useState } from 'react';
import {
  createExaminationType,
  updateExaminationType,
  deleteExaminationType,
  type TypeState,
} from './actions';
import { REPORT_TYPES, reportType } from '@/lib/reports';

const EMPTY: TypeState = {};

export type ExaminationType = {
  id: string;
  code: string;
  label: string;
  default_interval_months: number | null;
  sort_order: number;
  is_active: boolean;
  answers_json: Record<string, string> | null;
  /** Which report layout this type prints — see src/lib/reports.ts. */
  report_type: string;
  /** how many inspections quote this code or label — 0 means it is safe to delete */
  uses: number;
};

/**
 * Which report this examination type prints.
 *
 * Asked for by Larkin, 22 Dec 2026: "New examination types - select report
 * type." Until today there was one layout, so this choice did not exist. The
 * list is static — the report layouts are the forms Larkin sent (see
 * src/lib/reports.ts) — and the description under the select says what the
 * chosen form asks for so a person picking one can tell them apart.
 */
function ReportTypePicker({
  id,
  defaultValue,
  disabled,
}: {
  id: string;
  defaultValue?: string;
  disabled?: boolean;
}) {
  const [v, setV] = useState(defaultValue ?? 'LOLER');
  const chosen = reportType(v);
  return (
    <div className="field">
      <label htmlFor={id}>Report type</label>
      <select
        id={id}
        name="reportType"
        value={v}
        onChange={(e) => setV(e.target.value)}
        disabled={disabled}
      >
        {REPORT_TYPES.map((r) => (
          <option key={r.id} value={r.id}>
            {r.name}
          </option>
        ))}
      </select>
      <span className="muted" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
        {chosen.source}
        {chosen.checklist.length > 0
          ? ` · ${chosen.checklist.length} inspection points to tick during the examination`
          : ' · the statutory form, with the four questions on it'}
      </span>
    </div>
  );
}

function Message({ state }: { state: TypeState }) {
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
        role="status"
        style={{
          marginTop: 12,
          padding: '10px 14px',
          background: 'var(--surface-raised)',
          border: '1px solid var(--border)',
          borderLeft: '4px solid var(--st-in-text, #0a7a45)',
          borderRadius: 6,
          fontSize: 13,
        }}
      >
        {state.ok}
      </div>
    );
  }
  return null;
}

/** The four statutory yes/no questions, as a pair of buttons each. */
function Answers({
  answers,
  disabled,
}: {
  answers: Record<string, string>;
  disabled?: boolean;
}) {
  const rows: [string, string][] = [
    ['within_6_months', 'Within an interval of 6 months?'],
    ['within_12_months', 'Within an interval of 12 months?'],
    ['exam_scheme', 'In accordance with an examination scheme?'],
    ['exceptional_circumstances', 'After the occurrence of exceptional circumstances?'],
  ];

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {rows.map(([key, question]) => (
        <div key={key} className="field" style={{ margin: 0 }}>
          <label htmlFor={`ans-${key}`} style={{ fontSize: 12 }}>
            {question}
          </label>
          <select
            id={`ans-${key}`}
            name={key}
            defaultValue={answers[key] ?? 'NO'}
            disabled={disabled}
            style={{ minHeight: 36 }}
          >
            <option value="YES">YES</option>
            <option value="NO">NO</option>
          </select>
        </div>
      ))}
    </div>
  );
}

/** Add a new examination type. */
export function CreateTypeForm({ nextOrder }: { nextOrder: number }) {
  const [state, action, pending] = useActionState<TypeState, FormData>(
    createExaminationType,
    EMPTY
  );
  const [label, setLabel] = useState('');

  // The code is suggested from the label so a person does not have to invent
  // one, but it stays editable — a body with its own naming scheme should be
  // able to use it.
  const suggested = label
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40);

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
          <label htmlFor="et-label">Name on the certificate</label>
          <input
            id="et-label"
            name="label"
            required
            maxLength={80}
            disabled={pending}
            placeholder="e.g. Thorough examination (6 monthly)"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <div className="field">
          <label htmlFor="et-code">Code (stored against each examination)</label>
          <input
            id="et-code"
            name="code"
            required
            maxLength={40}
            disabled={pending}
            placeholder="e.g. THOROUGH_6M"
            defaultValue={suggested}
            key={suggested}
          />
        </div>
        <div className="field">
          <label htmlFor="et-months">Next due after (months)</label>
          <input
            id="et-months"
            name="months"
            type="number"
            min={1}
            max={120}
            disabled={pending}
            placeholder="leave empty if the type sets no interval"
          />
        </div>
        <div className="field">
          <label htmlFor="et-order">Show in the list at position</label>
          <input
            id="et-order"
            name="sortOrder"
            type="number"
            disabled={pending}
            defaultValue={nextOrder}
          />
        </div>
        <ReportTypePicker id="et-report-type" disabled={pending} />
      </div>

      <div style={{ marginTop: 16 }}>
        <div className="eyebrow" style={{ marginBottom: 8 }}>
          What this report says
        </div>
        <p className="muted" style={{ margin: '0 0 12px', fontSize: 12 }}>
          These are the answers printed on every report of this type. A 6-monthly
          report answers the 6-month question YES; an annual one answers the
          12-month question YES.
        </p>
        <Answers answers={{}} disabled={pending} />
      </div>

      <button className="btn btn-primary" style={{ marginTop: 16 }} disabled={pending}>
        {pending ? 'Adding…' : 'Add examination type'}
      </button>
      <Message state={state} />
    </form>
  );
}

/** One existing type: change it, deactivate it, or delete it if unused. */
export function TypeRow({ t }: { t: ExaminationType }) {
  const [state, action, pending] = useActionState<TypeState, FormData>(
    updateExaminationType,
    EMPTY
  );
  const [delState, delAction, delPending] = useActionState<TypeState, FormData>(
    deleteExaminationType,
    EMPTY
  );
  const [open, setOpen] = useState(false);

  return (
    <div className="card" style={{ padding: 16, marginBottom: 12 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <div style={{ minWidth: 0, flex: '1 1 260px' }}>
          <div style={{ fontWeight: 700, fontSize: 15 }}>{t.label}</div>
          <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>
            <span className="mono">{t.code}</span>
            {' · '}
            {t.default_interval_months === null
              ? 'no interval set'
              : `next due in ${t.default_interval_months} month${t.default_interval_months === 1 ? '' : 's'}`}
            {' · '}
            {reportType(t.report_type).source}
            {' · '}
            position {t.sort_order}
            {' · '}
            {t.uses === 0
              ? 'never used'
              : `${t.uses} examination${t.uses === 1 ? '' : 's'}`}
          </div>
        </div>

        {!t.is_active && (
          <span className="pill pill-never_tested" style={{ fontSize: 11 }}>
            Not offered
          </span>
        )}

        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 32, fontSize: 13 }}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Close' : 'Change'}
        </button>
      </div>

      {open && (
        <div style={{ marginTop: 16, borderTop: '1px solid var(--border)', paddingTop: 16 }}>
          <form action={action}>
            <input type="hidden" name="id" value={t.id} />
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                gap: 14,
              }}
            >
              <div className="field">
                <label htmlFor={`l-${t.id}`}>Name on the certificate</label>
                <input
                  id={`l-${t.id}`}
                  name="label"
                  required
                  maxLength={80}
                  defaultValue={t.label}
                  disabled={pending}
                />
              </div>
              <div className="field">
                <label htmlFor={`m-${t.id}`}>Next due after (months)</label>
                <input
                  id={`m-${t.id}`}
                  name="months"
                  type="number"
                  min={1}
                  max={120}
                  defaultValue={t.default_interval_months ?? ''}
                  disabled={pending}
                  placeholder="empty = sets no interval"
                />
              </div>
              <div className="field">
                <label htmlFor={`o-${t.id}`}>Show in the list at position</label>
                <input
                  id={`o-${t.id}`}
                  name="sortOrder"
                  type="number"
                  defaultValue={t.sort_order}
                  disabled={pending}
                />
              </div>
              <ReportTypePicker
                id={`rt-${t.id}`}
                defaultValue={t.report_type}
                disabled={pending}
              />
            </div>

            <div style={{ marginTop: 16 }}>
              <div className="eyebrow" style={{ marginBottom: 8 }}>
                What this report says
              </div>
              <Answers answers={t.answers_json ?? {}} disabled={pending} />
            </div>

            <label
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                marginTop: 16,
                fontSize: 13,
              }}
            >
              <input
                type="checkbox"
                name="isActive"
                defaultChecked={t.is_active}
                disabled={pending}
              />
              Offer this type when capturing an examination
            </label>

            <div style={{ display: 'flex', gap: 10, marginTop: 16, flexWrap: 'wrap' }}>
              <button className="btn btn-primary" disabled={pending}>
                {pending ? 'Saving…' : 'Save changes'}
              </button>
            </div>
            <Message state={state} />
          </form>

          {/* Deleting is only offered for a type nothing has ever used. For one
              that has history the database refuses, and deactivating is the
              right answer — so the button is not shown at all rather than shown
              and then refused. */}
          {t.uses === 0 ? (
            <form action={delAction} style={{ marginTop: 12 }}>
              <input type="hidden" name="id" value={t.id} />
              <button
                className="btn btn-secondary"
                style={{ height: 32, fontSize: 12, color: 'var(--danger)' }}
                disabled={delPending}
              >
                {delPending ? 'Removing…' : 'Delete this type'}
              </button>
              <Message state={delState} />
            </form>
          ) : (
            <p className="muted" style={{ margin: '12px 0 0', fontSize: 12 }}>
              This type has been used, so it cannot be deleted — turn off
              &ldquo;Offer this type&rdquo; above to hide it. Every report that
              already quotes it stays readable.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
