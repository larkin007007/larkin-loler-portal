'use client';

import { useActionState, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  COLUMN_BY_KEY,
  COLUMN_STORAGE_KEY,
  DEFAULT_COLUMNS,
  formatDate,
  parseStoredColumns,
  REGISTER_COLUMNS,
  statusWord,
  type ColumnKey,
  type RegisterRow,
} from '@/lib/register-columns';
import { addToQueue, setCustomer, setSite, type BulkResult } from './register-actions';

/**
 * The asset register as a working table.
 *
 * Spec Ch.9: "20,000 rows, virtualised. Search, saved filters, column config,
 * bulk select, keyboard navigation, CSV export. The workhorse." and Ch.4:
 * "Dense tables, keyboard shortcuts, multi-select, filters that persist, CSV in
 * and out. Optimise for throughput."
 *
 * WHAT STATE LIVES WHERE, AND WHY
 *
 *   sort, direction, filter  -> the URL. A filtered register is a thing you
 *                               send to somebody ("here are the overdue ones at
 *                               Harcourt"). A filter held in component state
 *                               cannot be sent, cannot be bookmarked, and is
 *                               lost by the back button. The URL also means the
 *                               export link is the same URL with a different
 *                               path — the file cannot disagree with the screen,
 *                               because they are the same query string.
 *   which columns            -> localStorage. A personal view preference, not
 *                               something to share. Persisted so the view
 *                               survives a reload (Ch.4: "filters that persist").
 *   which rows are ticked    -> component state, cleared whenever the result
 *                               set changes. A ticked box that is no longer on
 *                               screen is how people delete the wrong thing.
 */

type Props = {
  rows: RegisterRow[];
  truncated: boolean;
  facets: {
    statuses: string[];
    categories: string[];
    classes: string[];
  };
  customers: { id: string; name: string }[];
  sites: { id: string; name: string; customer_id: string }[];
  isAdmin: boolean;
  /** the register's row cap, shown when the list is cut short */
  limit: number;
};

/** The state of the bulk bar's most recent action. */
const EMPTY: BulkResult = {};

export function RegisterTable({
  rows,
  truncated,
  facets,
  customers,
  sites,
  isAdmin,
  limit,
}: Props) {
  const router = useRouter();
  const params = useSearchParams();

  const sort = params.get('sort') ?? '';
  const dir = params.get('dir') === 'desc' ? 'desc' : 'asc';

  const [cols, setCols] = useState<ColumnKey[]>(DEFAULT_COLUMNS);
  const [colsLoaded, setColsLoaded] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);

  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<{ ok?: string; error?: string } | null>(null);

  // Remember the view. Read in an effect, not in the initial state: this
  // component renders on the server first and localStorage does not exist
  // there, so reading it during render would produce a hydration mismatch.
  useEffect(() => {
    setCols(parseStoredColumns(window.localStorage.getItem(COLUMN_STORAGE_KEY)));
    setColsLoaded(true);
  }, []);

  useEffect(() => {
    if (!colsLoaded) return;
    window.localStorage.setItem(COLUMN_STORAGE_KEY, JSON.stringify(cols));
  }, [cols, colsLoaded]);

  // A ticked box that scrolls off the ends of a new result set is a bug
  // waiting to happen: the bulk bar would say "3 selected" and act on rows the
  // person can no longer see. Clear on any change of result set.
  const rowsKey = useMemo(() => rows.map((r) => r.id).join(','), [rows]);
  useEffect(() => {
    setSelected(new Set());
  }, [rowsKey]);

  const visibleCols = useMemo(
    () => cols.filter((k) => k in COLUMN_BY_KEY).map((k) => COLUMN_BY_KEY[k]),
    [cols]
  );

  /* ------------------------------------------------------------ the URL --- */

  const setParam = useCallback(
    (name: string, value: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (value === null || value === '') next.delete(name);
      else next.set(name, value);
      // `sort` and `dir` travel together: changing the column resets the
      // direction to ascending, which is what a click on a new heading means.
      router.replace(`/app${next.toString() ? `?${next}` : ''}`, { scroll: false });
    },
    [params, router]
  );

  function toggleSort(key: ColumnKey) {
    if (sort !== key) {
      const next = new URLSearchParams(params.toString());
      next.set('sort', key);
      next.delete('dir');
      router.replace(`/app?${next}`, { scroll: false });
      return;
    }
    setParam('dir', dir === 'asc' ? 'desc' : 'asc');
  }

  const hasFilter = [
    'q',
    'customerId',
    'siteId',
    'status',
    'category',
    'equipmentClass',
    'swlMin',
    'swlMax',
  ].some((k) => params.get(k));

  /* ------------------------------------------------------- bulk selection -- */

  const allSelected = rows.length > 0 && selected.size === rows.length;

  function toggleAll() {
    setSelected(
      allSelected ? new Set() : new Set(rows.map((r) => r.id))
    );
  }

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  /* -------------------------------------------------------- export links --- */

  const exportCols = cols.filter((k) => k !== 'photo').join(',');

  // The export query string is the SCREEN's query string plus the columns.
  // Built from the same `params`, so it cannot drift.
  const exportQuery = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of [
      'q',
      'customerId',
      'siteId',
      'status',
      'category',
      'equipmentClass',
      'swlMin',
      'swlMax',
      'sort',
      'dir',
    ]) {
      const v = params.get(k);
      if (v) q.set(k, v);
    }
    q.set('cols', exportCols);
    return q.toString();
  }, [params, exportCols]);

  const pdfSelected = `${exportQuery}&ids=${[...selected].join(',')}`;

  return (
    <>
      <RegisterToolbar
        facets={facets}
        customers={customers}
        sites={sites}
        panelOpen={panelOpen}
        setPanelOpen={setPanelOpen}
        cols={cols}
        setCols={setCols}
        hasFilter={hasFilter}
        exportQuery={exportQuery}
      />

      {notice?.error ? (
        <div className="banner" role="alert" style={{ marginBottom: 12 }}>
          {notice.error}
        </div>
      ) : null}
      {notice?.ok ? (
        <div
          className="card"
          role="status"
          style={{
            padding: '10px 14px',
            marginBottom: 12,
            borderLeft: '4px solid var(--st-in-text, #0a7a45)',
          }}
        >
          {notice.ok}
        </div>
      ) : null}

      {selected.size > 0 ? (
        <BulkBar
          selected={[...selected]}
          customers={customers}
          sites={sites}
          isAdmin={isAdmin}
          pdfHref={`/api/register/pdf?${pdfSelected}`}
          onDone={(r) => {
            setNotice(r);
            setSelected(new Set());
          }}
          onKeep={() => setNotice(null)}
        />
      ) : null}

      {truncated ? (
        <p
          className="muted"
          style={{ marginTop: 0, marginBottom: 10, fontSize: 12 }}
        >
          Showing the first {limit} assets. Narrow the filter to see the rest —
          the register is not yet virtualised, so it will not carry a 20,000-row
          list.
        </p>
      ) : null}

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                <th style={{ width: 36, paddingRight: 0 }}>
                  <input
                    type="checkbox"
                    aria-label={
                      allSelected ? 'Clear the selection' : 'Select all rows'
                    }
                    checked={allSelected}
                    // A half-ticked box is how a person sees there is a
                    // selection further down the list. It is an ARIA state,
                    // not a CSS trick.
                    ref={(el) => {
                      if (el) el.indeterminate = selected.size > 0 && !allSelected;
                    }}
                    onChange={toggleAll}
                    style={{ width: 16, height: 16, cursor: 'pointer' }}
                  />
                </th>
                {visibleCols.map((c) =>
                  c.key === 'photo' ? (
                    <th key={c.key} style={{ width: 56 }} />
                  ) : (
                    <th key={c.key} aria-sort={ariaSort(sort, dir, c.key)}>
                      <button
                        type="button"
                        onClick={() => toggleSort(c.key)}
                        className="th-sort"
                        title={`Sort by ${c.header}`}
                      >
                        {c.header}
                        <span aria-hidden="true" className="th-arrow">
                          {sort === c.key ? (dir === 'asc' ? '▲' : '▼') : '↕'}
                        </span>
                      </button>
                    </th>
                  )
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr
                  key={a.id}
                  className={selected.has(a.id) ? 'row-selected' : undefined}
                >
                  <td style={{ paddingRight: 0 }}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${a.asset_tag}`}
                      checked={selected.has(a.id)}
                      onChange={() => toggleOne(a.id)}
                      style={{ width: 16, height: 16, cursor: 'pointer' }}
                    />
                  </td>
                  {visibleCols.map((c) => (
                    <Cell key={c.key} col={c.key} row={a} />
                  ))}
                </tr>
              ))}
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={visibleCols.length + 1}
                    style={{ padding: 40, textAlign: 'center' }}
                  >
                    <p style={{ margin: 0, fontWeight: 600 }}>
                      No assets match that filter.
                    </p>
                    <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
                      {hasFilter ? (
                        <Link
                          href="/app"
                          style={{ textDecoration: 'underline' }}
                        >
                          Clear the filter
                        </Link>
                      ) : (
                        'This organisation has no assets yet.'
                      )}
                    </p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

function ariaSort(
  sort: string,
  dir: string,
  key: ColumnKey
): 'ascending' | 'descending' | 'none' {
  if (sort !== key) return 'none';
  return dir === 'asc' ? 'ascending' : 'descending';
}

/* --------------------------------------------------------------- a cell --- */

function Cell({ col, row }: { col: ColumnKey; row: RegisterRow }) {
  switch (col) {
    case 'photo':
      return (
        <td style={{ paddingTop: 4, paddingBottom: 4 }}>
          {row.has_photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/assets/${row.id}/photo`}
              alt=""
              width={40}
              height={40}
              loading="lazy"
              style={{
                width: 40,
                height: 40,
                objectFit: 'cover',
                borderRadius: 4,
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
                display: 'block',
              }}
            />
          ) : (
            <div
              aria-hidden="true"
              style={{
                width: 40,
                height: 40,
                borderRadius: 4,
                border: '1px dashed var(--border)',
              }}
            />
          )}
        </td>
      );
    case 'asset_tag':
      return (
        <td className="mono" style={{ fontWeight: 600 }}>
          <Link href={`/app/assets/${row.id}`} style={{ textDecoration: 'underline' }}>
            {row.asset_tag}
          </Link>
        </td>
      );
    case 'description':
      return <td>{row.description}</td>;
    case 'customer_name':
      return <td>{row.customer_name}</td>;
    case 'site_name':
      return <td className="muted">{row.site_name ?? '—'}</td>;
    case 'status':
      return (
        <td>
          <span className={`pill pill-${row.status}`}>{statusWord(row.status)}</span>
        </td>
      );
    case 'next_due_at':
      return <td className="mono">{formatDate(row.next_due_at)}</td>;
    case 'last_examined_at':
      return <td className="mono muted">{formatDate(row.last_examined_at)}</td>;
    case 'serial_number':
      return <td className="mono">{row.serial_number ?? '—'}</td>;
    case 'category':
      return <td>{row.category ?? '—'}</td>;
    case 'equipment_class':
      return <td>{row.equipment_class ?? '—'}</td>;
    case 'swl_kg':
      return <td className="num">{row.swl_kg === null ? '—' : row.swl_kg.toLocaleString('en-GB')}</td>;
    case 'model_name':
      return <td className="muted">{row.model_name ?? '—'}</td>;
  }
}

/* -------------------------------------------------------------- toolbar --- */

function RegisterToolbar({
  facets,
  customers,
  sites,
  panelOpen,
  setPanelOpen,
  cols,
  setCols,
  hasFilter,
  exportQuery,
}: {
  facets: Props['facets'];
  customers: Props['customers'];
  sites: Props['sites'];
  panelOpen: boolean;
  setPanelOpen: (v: boolean) => void;
  cols: ColumnKey[];
  setCols: (v: ColumnKey[]) => void;
  hasFilter: boolean;
  exportQuery: string;
}) {
  const router = useRouter();
  const params = useSearchParams();

  function setFilter(name: string, value: string) {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(name, value);
    else next.delete(name);
    router.replace(`/app${next.toString() ? `?${next}` : ''}`, { scroll: false });
  }

  return (
    <div className="reg-toolbar">
      {/* The text search is a form so Enter submits it the way a person
          expects, rather than debouncing a request per keystroke. */}
      <form
        className="reg-search"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          setFilter('q', String(fd.get('q') ?? '').trim());
        }}
      >
        <input
          type="search"
          name="q"
          defaultValue={params.get('q') ?? ''}
          placeholder="Tag, description or serial"
          aria-label="Search the register"
          className="reg-input"
        />
        <button className="btn btn-secondary" type="submit">
          Search
        </button>
      </form>

      <select
        className="reg-input"
        aria-label="Filter by status"
        value={params.get('status') ?? ''}
        onChange={(e) => setFilter('status', e.target.value)}
      >
        <option value="">Any status</option>
        {facets.statuses.map((s) => (
          <option key={s} value={s}>
            {statusWord(s)}
          </option>
        ))}
      </select>

      <select
        className="reg-input"
        aria-label="Filter by customer"
        value={params.get('customerId') ?? ''}
        onChange={(e) => setFilter('customerId', e.target.value)}
      >
        <option value="">Any customer</option>
        {customers.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>

      <select
        className="reg-input"
        aria-label="Filter by location"
        value={params.get('siteId') ?? ''}
        onChange={(e) => setFilter('siteId', e.target.value)}
      >
        <option value="">Any location</option>
        {sites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>

      {facets.categories.length > 0 ? (
        <select
          className="reg-input"
          aria-label="Filter by category"
          value={params.get('category') ?? ''}
          onChange={(e) => setFilter('category', e.target.value)}
        >
          <option value="">Any category</option>
          {facets.categories.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      ) : null}

      {facets.classes.length > 0 ? (
        <select
          className="reg-input"
          aria-label="Filter by equipment class"
          value={params.get('equipmentClass') ?? ''}
          onChange={(e) => setFilter('equipmentClass', e.target.value)}
        >
          <option value="">Any class</option>
          {facets.classes.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
      ) : null}

      {/* SWL in kg. Two boxes, not a slider: a slider cannot express "10,000
          or more" without hunting for the end stop. */}
      <form
        className="reg-swl"
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          const next = new URLSearchParams(params.toString());
          for (const k of ['swlMin', 'swlMax']) {
            const v = String(fd.get(k) ?? '').trim();
            if (v) next.set(k, v);
            else next.delete(k);
          }
          router.replace(`/app${next.toString() ? `?${next}` : ''}`, {
            scroll: false,
          });
        }}
      >
        <input
          type="number"
          name="swlMin"
          inputMode="numeric"
          min={0}
          defaultValue={params.get('swlMin') ?? ''}
          placeholder="SWL from"
          aria-label="Minimum safe working load in kilograms"
          className="reg-input reg-input-num"
        />
        <input
          type="number"
          name="swlMax"
          inputMode="numeric"
          min={0}
          defaultValue={params.get('swlMax') ?? ''}
          placeholder="to"
          aria-label="Maximum safe working load in kilograms"
          className="reg-input reg-input-num"
        />
        <button className="btn btn-secondary" type="submit">
          Apply
        </button>
      </form>

      {hasFilter ? (
        <Link href="/app" className="btn btn-secondary">
          Clear
        </Link>
      ) : null}

      <span style={{ flex: '1 1 auto' }} />

      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => setPanelOpen(!panelOpen)}
        aria-expanded={panelOpen}
      >
        Columns ({cols.length})
      </button>

      <a className="btn btn-secondary" href={`/api/register/export?format=csv&${exportQuery}`}>
        CSV
      </a>
      <a className="btn btn-secondary" href={`/api/register/export?format=xlsx&${exportQuery}`}>
        Excel
      </a>
      <a
        className="btn btn-secondary"
        href={`/api/register/pdf?${exportQuery}`}
        target="_blank"
        rel="noopener"
      >
        Print PDF
      </a>

      {panelOpen ? (
        <ColumnsPanel cols={cols} setCols={setCols} onClose={() => setPanelOpen(false)} />
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------- columns panel --- */

const PICKABLE = REGISTER_COLUMNS.filter((c) => c.key !== 'photo');

function ColumnsPanel({
  cols,
  setCols,
  onClose,
}: {
  cols: ColumnKey[];
  setCols: (v: ColumnKey[]) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Escape closes. A panel with no visible close on a phone is a trap.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  function toggle(key: ColumnKey) {
    const has = cols.includes(key);
    // Keep the column order of REGISTER_COLUMNS, not the order of clicking: a
    // register whose columns shuffle is harder to read than one with a column
    // missing.
    if (has) {
      // Never empty: a table with no columns is not a table.
      if (cols.length <= 1) return;
      setCols(cols.filter((k) => k !== key));
    } else {
      const next = new Set([...cols, key]);
      setCols(
        REGISTER_COLUMNS.map((c) => c.key).filter((k) => next.has(k)) as ColumnKey[]
      );
    }
  }

  return (
    <div className="cols-panel" ref={ref} role="dialog" aria-label="Choose columns">
      <div className="cols-panel-head">
        <strong style={{ fontSize: 13 }}>Show these columns</strong>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 26, fontSize: 12 }}
          onClick={onClose}
        >
          Done
        </button>
      </div>

      {PICKABLE.map((c) => (
        <label key={c.key} className="cols-item">
          <input
            type="checkbox"
            checked={cols.includes(c.key)}
            onChange={() => toggle(c.key)}
          />
          {c.header}
        </label>
      ))}

      <div style={{ marginTop: 8 }}>
        <button
          type="button"
          className="btn btn-secondary"
          style={{ height: 28, fontSize: 12, width: '100%' }}
          onClick={() => setCols(DEFAULT_COLUMNS)}
        >
          Reset to the usual seven
        </button>
      </div>

      <p className="muted" style={{ margin: '8px 0 0', fontSize: 11 }}>
        Saved in this browser. The photo column is always drawn where there is a
        photograph to show.
      </p>
    </div>
  );
}

/* ------------------------------------------------------------- bulk bar --- */

function BulkBar({
  selected,
  customers,
  sites,
  isAdmin,
  pdfHref,
  onDone,
  onKeep,
}: {
  selected: string[];
  customers: Props['customers'];
  sites: Props['sites'];
  isAdmin: boolean;
  pdfHref: string;
  onDone: (r: BulkResult) => void;
  onKeep: () => void;
}) {
  const n = selected.length;
  const [mode, setMode] = useState<'none' | 'customer' | 'site'>('none');

  // A hidden input carries the selection into each server action. The checkboxes
  // are in the table above; a form per action would have to duplicate them, so
  // the ids are written once here.
  const ids = selected.map((id) => (
    <input key={id} type="hidden" name="ids" value={id} />
  ));

  return (
    <form
      className="bulk-bar"
      onSubmit={(e) => e.preventDefault()}
      aria-label="Bulk actions on the selected assets"
    >
      <strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
        {n} selected
      </strong>
      {ids}

      <QueueForm onDone={onDone} />

      <a className="btn btn-secondary" href={pdfHref} target="_blank" rel="noopener">
        Print these {n}
      </a>

      {isAdmin ? (
        <>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setMode(mode === 'customer' ? 'none' : 'customer')}
          >
            Change customer
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setMode(mode === 'site' ? 'none' : 'site')}
          >
            Change location
          </button>
        </>
      ) : (
        <span className="muted" style={{ fontSize: 12 }}>
          Changing customer or location is for administrators.
        </span>
      )}

      {mode === 'customer' ? (
        <CustomerForm customers={customers} onDone={onDone} onCancel={() => setMode('none')} />
      ) : null}
      {mode === 'site' ? (
        <SiteForm sites={sites} onDone={onDone} onCancel={() => setMode('none')} />
      ) : null}
    </form>
  );
}

function Result({ state }: { state: BulkResult }) {
  if (state.error) {
    return (
      <div className="banner" role="alert" style={{ width: '100%' }}>
        {state.error}
      </div>
    );
  }
  if (state.ok) {
    return <span className="bulk-ok">{state.ok}</span>;
  }
  return null;
}

function QueueForm({ onDone }: { onDone: (r: BulkResult) => void }) {
  const [state, action, pending] = useActionState(addToQueue, EMPTY);

  useEffect(() => {
    if (state.ok || state.error) onDone(state);
  }, [state, onDone]);

  return (
    <>
      <input
        type="text"
        name="note"
        placeholder="Note (optional)"
        aria-label="A note for the work queue"
        className="reg-input"
        style={{ maxWidth: 180 }}
      />
      <button className="btn btn-primary" formAction={action} disabled={pending}>
        {pending ? 'Adding…' : 'Add to queue'}
      </button>
      <Result state={state} />
    </>
  );
}

function CustomerForm({
  customers,
  onDone,
  onCancel,
}: {
  customers: Props['customers'];
  onDone: (r: BulkResult) => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState(setCustomer, EMPTY);

  useEffect(() => {
    if (state.ok || state.error) onDone(state);
  }, [state, onDone]);

  return (
    <>
      <select name="customerId" className="reg-input" aria-label="New customer">
        <option value="">Choose a customer…</option>
        {customers.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      <button className="btn btn-primary" formAction={action} disabled={pending}>
        {pending ? 'Moving…' : 'Move'}
      </button>
      <button type="button" className="btn btn-secondary" onClick={onCancel}>
        Cancel
      </button>
      <Result state={state} />
    </>
  );
}

function SiteForm({
  sites,
  onDone,
  onCancel,
}: {
  sites: Props['sites'];
  onDone: (r: BulkResult) => void;
  onCancel: () => void;
}) {
  const [state, action, pending] = useActionState(setSite, EMPTY);

  useEffect(() => {
    if (state.ok || state.error) onDone(state);
  }, [state, onDone]);

  return (
    <>
      <select name="siteId" className="reg-input" aria-label="New location">
        <option value="">No location</option>
        {sites.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
      <button className="btn btn-primary" formAction={action} disabled={pending}>
        {pending ? 'Moving…' : 'Move'}
      </button>
      <button type="button" className="btn btn-secondary" onClick={onCancel}>
        Cancel
      </button>
      <Result state={state} />
    </>
  );
}
