'use client';

import { useMemo, useRef, useState } from 'react';
import {
  commitCustomerImport,
  commitAssetImport,
  previewCustomerImport,
  previewAssetImport,
  type CommitResult,
  type ImportPreview,
  type PreviewCustomer,
  type PreviewState,
  type CustomerPreviewState,
} from './actions';
import { pickList } from '@/lib/customer-match';

/**
 * The import screen.
 *
 * One file at a time, two steps: read it, then write it. Nothing is written
 * until the second button, and the second button does not appear until every
 * row has been understood.
 *
 * THE CUSTOMER QUESTION IS THE WHOLE REASON THIS IS TWO STEPS
 * An asset sheet names its customer. This register already has customers, and
 * the spelling in a five-year-old spreadsheet is rarely the spelling in the
 * system. So each distinct name in the file is put in front of the person with:
 *
 *   - the exact match chosen already, when there is one (nothing to do)
 *   - otherwise a dropdown that opens on the NEAREST MATCHES at the top, then
 *     the rest alphabetically, with a box to type and filter — because the
 *     alphabet is no use when you cannot remember whether it is under "Larkin"
 *     or "Larkin Engineering"
 *   - and, when nothing matches, a choice between "create a new customer" and
 *     stopping
 *
 * The picker never decides by itself. A similarity score orders a list; a
 * person still picks from it. Silently linking "Larkin Hire" to "Larkin Plant
 * Hire" would be a cross-account data fault caused by an adjective.
 */

type Props = {
  /** existing customers, for the pickers */
  customers: { id: string; name: string; account_ref: string | null }[];
  isAdmin: boolean;
};

type Kind = 'assets' | 'customers';

export function ImportClient({ customers, isAdmin }: Props) {
  const [kind, setKind] = useState<Kind>('assets');
  const [file, setFile] = useState<File | null>(null);
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [customerPreview, setCustomerPreview] = useState<{ rowCount: number; names: string[]; duplicates: string[]; error?: string; missing?: string[]; errors?: { rowNumber: number; column: string; message: string }[]; totalErrors?: number } | null>(null);

  // The answers: normalised sheet name -> customer id, or '__new__' / '' for none.
  const [answers, setAnswers] = useState<Record<string, string>>({});
  // 'refuse' is the default because the safe failure is the loud one. An
  // examiner cannot create customers at all (RLS: customers INSERT is admin
  // only, RLS sits under the app), so for them there is nothing to choose.
  const [policy, setPolicy] = useState<'refuse' | 'add'>('refuse');
  const [writing, setWriting] = useState(false);
  const [result, setResult] = useState<CommitResult | null>(null);

  const fileRef = useRef<HTMLInputElement>(null);

  function reset() {
    setFile(null);
    setPreview(null);
    setPreviewError(null);
    setCustomerPreview(null);
    setAnswers({});
    setResult(null);
    setPolicy('refuse');
    if (fileRef.current) fileRef.current.value = '';
  }

  async function read() {
    const f = fileRef.current?.files?.[0] ?? null;
    if (!f) {
      setPreviewError('Choose a spreadsheet first.');
      return;
    }
    setFile(f);
    setReading(true);
    setPreview(null);
    setPreviewError(null);
    setCustomerPreview(null);
    setResult(null);
    setAnswers({});

    try {
      const fd = new FormData();
      fd.set('file', f);

      if (kind === 'assets') {
        const state: PreviewState = await previewAssetImport(fd);
        if (state.error) {
          setPreviewError(state.error);
        } else if (state.preview) {
          if (!state.preview.ok) {
            setPreview(state.preview);
            setPreviewError(state.preview.error);
          } else {
            setPreview(state.preview);
            // Pre-fill: exact matches are settled, everything else starts
            // unresolved so the person has to look at it.
            const next: Record<string, string> = {};
            for (const c of state.preview.customers) {
              if (c.exact) next[c.key] = c.exact.id;
            }
            setAnswers(next);
          }
        }
      } else {
        const state: CustomerPreviewState = await previewCustomerImport(fd);
        if (state.error) {
          setPreviewError(state.error);
        } else if (state.preview) {
          if (!state.preview.ok) {
            setCustomerPreview({
              rowCount: 0,
              names: [],
              duplicates: [],
              error: state.preview.error,
              missing: state.preview.missing,
              errors: state.preview.errors,
              totalErrors: state.preview.totalErrors,
            });
            setPreviewError(state.preview.error);
          } else {
            setCustomerPreview(state.preview);
          }
        }
      }
    } catch (err) {
      setPreviewError((err as Error).message ?? 'That file could not be read.');
    } finally {
      setReading(false);
    }
  }

  // Names the file has that an exact match did not settle — these are the ones
  // the person has to think about, and the reason the policy question is asked
  // at all. A file where every name matches exactly gets no question.
  const needsAttention = useMemo(() => {
    if (!preview || !preview.ok) return [];
    return preview.customers.filter((c) => !c.exact);
  }, [preview]);

  // Names left with no answer: neither an exact match, nor picked from the
  // list, nor marked "create a new customer".
  const unanswered = useMemo(() => {
    if (!preview || !preview.ok) return [];
    return preview.customers.filter((c) => !answers[c.key]);
  }, [preview, answers]);

  // HOW THE TWO CHOICES DIFFER, and why both are needed.
  //
  //   refuse — nothing new is created. So every name must point at a customer
  //            that already exists, and a name left unpointed is a stop. This
  //            is the default because the safe failure is the loud one.
  //   add    — any name left unpicked becomes a new customer.
  //
  // Neither choice is hidden behind the other, and neither acts on its own: a
  // name only becomes a new customer when the person has said so.
  const blocked = policy === 'refuse' && unanswered.length > 0;

  const willCreate = useMemo(() => {
    if (!preview || !preview.ok) return 0;
    return preview.customers.filter(
      (c) => answers[c.key] === '__new__' || (!answers[c.key] && policy === 'add')
    ).length;
  }, [preview, answers, policy]);

  async function write() {
    if (!file) return;
    setWriting(true);
    setResult(null);
    try {
      const fd = new FormData();
      fd.set('file', file);
      if (kind === 'assets') {
        fd.set('policy', policy);
        for (const [key, value] of Object.entries(answers)) {
          if (value) fd.set(`cu:${key}`, value);
        }
        const r = await commitAssetImport({}, fd);
        setResult(r);
      } else {
        const r = await commitCustomerImport({}, fd);
        setResult(r);
      }
    } catch (err) {
      setResult({ error: (err as Error).message ?? 'The import failed.' });
    } finally {
      setWriting(false);
    }
  }

  const ready =
    kind === 'assets'
      ? Boolean(preview && preview.ok && !blocked)
      : Boolean(customerPreview && customerPreview.error === undefined && customerPreview.rowCount > 0);

  return (
    <div>
      {/* ---------------------------------------------------------- step 1 -- */}
      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px' }}>
          1. Choose a spreadsheet
        </h2>
        <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
          An .xlsx or a .csv. Nothing is written until you press the second
          button, so it is safe to look first.
        </p>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <button
            type="button"
            className={kind === 'assets' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => {
              setKind('assets');
              reset();
            }}
          >
            Assets
          </button>
          <button
            type="button"
            className={kind === 'customers' ? 'btn btn-primary' : 'btn btn-secondary'}
            onClick={() => {
              setKind('customers');
              reset();
            }}
            disabled={!isAdmin}
            title={isAdmin ? undefined : 'Only an administrator can add customers.'}
          >
            Customers
          </button>
          <span style={{ flex: '1 1 auto' }} />
          <a
            className="btn btn-secondary"
            href={`/api/import/template?kind=${kind}`}
            download
          >
            Download the {kind === 'assets' ? 'assets' : 'customers'} template
          </a>
        </div>

        <div style={{ marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={() => {
              setPreview(null);
              setPreviewError(null);
              setCustomerPreview(null);
              setResult(null);
              setAnswers({});
            }}
            aria-label="Spreadsheet to import"
          />
          <button className="btn btn-primary" onClick={read} disabled={reading}>
            {reading ? 'Reading…' : 'Read the file'}
          </button>
        </div>

        {previewError ? (
          <div className="banner" role="alert" style={{ marginTop: 14 }}>
            {previewError}
          </div>
        ) : null}
      </div>

      {/* ---------------------------------------------------------- step 2 -- */}
      {kind === 'assets' && preview && preview.ok ? (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px' }}>
            2. Check it
          </h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 14 }}>
            <strong>{preview.rowCount.toLocaleString('en-GB')}</strong> asset
            {preview.rowCount === 1 ? '' : 's'} in <strong>{preview.fileName}</strong>, every
            row understood. Nothing has been written yet.
          </p>

          {preview.notes.length > 0 ? (
            <div style={{ marginBottom: 16 }}>
              {preview.notes.map((n) => (
                <div
                  key={n}
                  className="card"
                  style={{
                    padding: '10px 14px',
                    marginBottom: 8,
                    borderLeft: '4px solid var(--accent)',
                    fontSize: 13,
                  }}
                >
                  {n}
                </div>
              ))}
            </div>
          ) : null}

          <h3 style={{ fontSize: 14, fontWeight: 700, margin: '0 0 10px' }}>
            Customers in this file
          </h3>
          <p className="muted" style={{ marginTop: 0, marginBottom: 14, fontSize: 13 }}>
            Each name in your sheet has to point at a customer on the register.
            Names that already match exactly are done. For the rest, pick the
            customer it means — the nearest names are at the top.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {preview.customers.map((c) => (
              <CustomerRow
                key={c.key}
                customer={c}
                customers={customers}
                value={answers[c.key] ?? ''}
                onChange={(v) => setAnswers((prev) => ({ ...prev, [c.key]: v }))}
              />
            ))}
          </div>

          {preview.siteMisses.length > 0 ? (
            <div
              className="card"
              style={{
                padding: '10px 14px',
                marginTop: 16,
                borderLeft: '4px solid var(--accent)',
                fontSize: 13,
              }}
            >
              These location names are not on the register for their customer, so
              those assets will be imported with no location:{' '}
              <strong>{preview.siteMisses.join(', ')}</strong>. Add the sites on
              the Customers screen first if you would rather they were recorded.
            </div>
          ) : null}
        </div>
      ) : null}

      {kind === 'customers' && customerPreview && !customerPreview.error ? (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px' }}>
            2. Check it
          </h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
            <strong>{customerPreview.rowCount.toLocaleString('en-GB')}</strong>{' '}
            customer{customerPreview.rowCount === 1 ? '' : 's'} to add.
          </p>

          {customerPreview.duplicates.length > 0 ? (
            <div className="banner" role="alert" style={{ marginBottom: 12 }}>
              These are already on the register, so nothing can be imported
              until they are removed from the sheet:{' '}
              <strong>{customerPreview.duplicates.join(', ')}</strong>.
            </div>
          ) : null}

          <ul style={{ margin: 0, paddingLeft: 20, fontSize: 13 }}>
            {customerPreview.names.slice(0, 20).map((n, i) => (
              <li key={`${n}-${i}`}>{n}</li>
            ))}
          </ul>
          {customerPreview.names.length > 20 ? (
            <p className="muted" style={{ fontSize: 12, marginBottom: 0 }}>
              …and {customerPreview.names.length - 20} more.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* ---------------------------------------------------------- step 3 -- */}
      {kind === 'assets' && preview && preview.ok && needsAttention.length > 0 ? (
        <div className="card" style={{ padding: 20, marginBottom: 20 }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 8px' }}>
            What should happen to a name you have not matched?
          </h3>
          <p className="muted" style={{ marginTop: 0, marginBottom: 14, fontSize: 13 }}>
            {unanswered.length > 0
              ? `${unanswered.length} name${unanswered.length === 1 ? '' : 's'} above still need${unanswered.length === 1 ? 's' : ''} a decision.`
              : 'Every name above has been dealt with.'}{' '}
            Pick one of the two.
          </p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <input
                type="radio"
                name="policy"
                checked={policy === 'refuse'}
                onChange={() => setPolicy('refuse')}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong>Refuse</strong> — create no customers. Every name in the
                sheet must point at a customer that already exists, so nothing is
                imported until each one is picked.
                {policy === 'refuse' && unanswered.length > 0 ? (
                  <span className="muted"> {unanswered.length} still to pick.</span>
                ) : null}
              </span>
            </label>
            <label style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
              <input
                type="radio"
                name="policy"
                checked={policy === 'add'}
                onChange={() => setPolicy('add')}
                disabled={!isAdmin}
                style={{ marginTop: 3 }}
              />
              <span>
                <strong>Add</strong> — create a new customer for any name you have
                not matched by hand.
                <span className="muted">
                  {' '}
                  {!isAdmin
                    ? 'Only an administrator can add customers, so you have to pick one from the list.'
                    : willCreate === 0
                      ? 'Nothing would be created.'
                      : `${willCreate} would be created.`}
                </span>
              </span>
            </label>
          </div>
        </div>
      ) : null}

      {ready || (kind === 'assets' && preview && preview.ok) ? (
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <button
            className="btn btn-primary"
            onClick={write}
            disabled={writing || !file || blocked}
          >
            {writing
              ? 'Importing…'
              : kind === 'assets'
                ? `Import ${preview && preview.ok ? preview.rowCount.toLocaleString('en-GB') : ''} assets`
                : `Import ${customerPreview ? customerPreview.rowCount.toLocaleString('en-GB') : ''} customers`}
          </button>
          <button type="button" className="btn btn-secondary" onClick={reset} disabled={writing}>
            Start again
          </button>
          {blocked ? (
            <span className="muted" style={{ fontSize: 12 }}>
              Pick a customer for the {unanswered.length} name
              {unanswered.length === 1 ? '' : 's'} above, or choose Add.
            </span>
          ) : null}
        </div>
      ) : null}

      {result?.error ? (
        <div className="banner" role="alert" style={{ marginTop: 14 }}>
          {result.error}
        </div>
      ) : null}
      {result?.ok ? (
        <div
          className="card"
          role="status"
          style={{
            padding: '14px 16px',
            marginTop: 14,
            borderLeft: '4px solid var(--st-in-text, #0a7a45)',
          }}
        >
          {result.ok}
        </div>
      ) : null}
    </div>
  );
}

/* ------------------------------------------------------- one customer name -- */

function CustomerRow({
  customer,
  customers,
  value,
  onChange,
}: {
  customer: PreviewCustomer;
  customers: { id: string; name: string; account_ref: string | null }[];
  value: string;
  onChange: (v: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState('');

  // Nearest matches first, then everyone else alphabetically — see pickList.
  // The sheet's own spelling ranks the groups; only typing narrows the list, so
  // an empty box still offers the whole register.
  const { top, rest } = useMemo(
    () => pickList(customers, { name: customer.text, typed }),
    [customers, customer.text, typed]
  );

  const chosen = value && value !== '__new__' ? customers.find((c) => c.id === value) : null;

  // A name that matched exactly is still changeable. "Anglo Ltd" and "Anglo
  // Limited" normalise to the same key but are not always the same company, and
  // the picker must not be a trapdoor that closes once the server has guessed.
  const settled = Boolean(value) && value !== '__new__';

  const pill =
    value === '__new__' ? (
      <span className="pill pill-due_soon">will be created</span>
    ) : chosen ? (
      <span className="pill pill-in_test">→ {chosen.name}</span>
    ) : (
      <span className="pill pill-overdue">needs a decision</span>
    );

  return (
    <div className="card" style={{ padding: '12px 14px' }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <strong style={{ fontSize: 14 }}>{customer.text}</strong>
        <span className="muted" style={{ fontSize: 12 }}>
          {customer.rows} row{customer.rows === 1 ? '' : 's'}
        </span>
        {customer.exact && value === customer.exact.id && !open ? (
          <span className="muted" style={{ fontSize: 12 }}>
            exact match
          </span>
        ) : null}
        <span style={{ flex: '1 1 auto' }} />
        {pill}
      </div>

      {!open ? (
        <button
          type="button"
          className="btn btn-secondary"
          style={{ marginTop: 10, height: 30, fontSize: 12 }}
          onClick={() => setOpen(true)}
        >
          {settled ? 'Change' : 'Choose a customer'}
        </button>
      ) : (
        <div style={{ marginTop: 10 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              type="text"
              autoFocus
              placeholder="Type to filter, or leave blank for nearest matches"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              style={{
                flex: '1 1 260px',
                height: 34,
                padding: '0 10px',
                border: '1px solid var(--border)',
                borderRadius: 6,
                fontSize: 13,
              }}
            />
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 34, fontSize: 12 }}
              onClick={() => {
                onChange('__new__');
                setOpen(false);
                setTyped('');
              }}
            >
              Create a new customer
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              style={{ height: 34, fontSize: 12 }}
              onClick={() => {
                setOpen(false);
                setTyped('');
              }}
            >
              Cancel
            </button>
          </div>

          <div
            className="card"
            style={{
              marginTop: 8,
              maxHeight: 280,
              overflowY: 'auto',
              padding: 0,
            }}
          >
            {top.length > 0 ? <GroupLabel>Nearest matches</GroupLabel> : null}
            {top.map((s) => (
              <button
                key={s.id}
                type="button"
                className="pick-row"
                aria-current={value === s.id ? 'true' : undefined}
                onClick={() => {
                  onChange(s.id);
                  setOpen(false);
                  setTyped('');
                }}
              >
                <span style={{ fontWeight: 600 }}>{s.name}</span>
                {s.text ? <span className="muted pick-note">{s.text}</span> : null}
              </button>
            ))}

            {rest.length > 0 ? (
              <GroupLabel>
                {typed.trim() ? `${rest.length} matching, A–Z` : 'All customers, A–Z'}
              </GroupLabel>
            ) : null}
            {rest.map((c) => (
              <button
                key={c.id}
                type="button"
                className="pick-row"
                aria-current={value === c.id ? 'true' : undefined}
                onClick={() => {
                  onChange(c.id);
                  setOpen(false);
                  setTyped('');
                }}
              >
                <span>{c.name}</span>
                {c.text ? <span className="muted pick-note">{c.text}</span> : null}
              </button>
            ))}

            {rest.length === 0 && top.length === 0 ? (
              <p className="muted" style={{ padding: 14, margin: 0, fontSize: 13 }}>
                Nothing matches “{typed}”. Try fewer letters, or create a new
                customer.
              </p>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

function GroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="muted"
      style={{
        padding: '8px 14px 4px',
        fontSize: 11,
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        fontWeight: 700,
        borderBottom: '1px solid var(--border)',
      }}
    >
      {children}
    </div>
  );
}
