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
import { PAGE_SIZES } from '@/lib/register-page';
import { FILTER_KEYS, type RegisterFilter } from '@/lib/register-params';
import { addToQueue, setCustomer, setSite, type BulkResult } from './register-actions';

/**
 * The asset register as a working table.
 *
 * Spec Ch.9: "20,000 rows, virtualised. Search, saved filters, column config,
 * bulk select, keyboard navigation, CSV export. The workhorse." and Ch.4:
 * "Dense tables, keyboard shortcuts, multi-select, filters that persist, CSV in
 * and out. Optimise for throughput."
 *
 * PAGED, AND A SELECTION THAT SPANS PAGES — changed 17 Dec 2026
 *
 * Larkin: "select all from the current page as well as all pages to enable any
 * change, push or print commands". So there are two levels of "all":
 *
 *   the header checkbox      — every row ON THIS PAGE.
 *   the "select all N" link  — every row MATCHING THE FILTER, on every page.
 *
 * The second is not a list of ids in the browser: it is a flag. When the flag is
 * on, the bulk bar sends the FILTER to the server and the server rebuilds the
 * set with the same buildWhere() the screen used. That keeps a 100,000-row
 * selection one small request instead of a 3.6 MB form post, and it means the
 * server never takes a caller's word for which rows are in "everything".
 *
 * Rows ticked off while the flag is on are sent as exclusions.
 *
 * WHAT STATE LIVES WHERE, AND WHY
 *
 *   sort, direction, filter,
 *   page, page size         -> the URL. A filtered register is a thing you send
 *                              to somebody ("here are the overdue ones at
 *                              Harcourt, page 3"). A filter held in component
 *                              state cannot be sent, cannot be bookmarked, and
 *                              is lost by the back button. The URL also means
 *                              the export link is the same URL with a different
 *                              path — the file cannot disagree with the screen,
 *                              because they are the same query string.
 *   which columns           -> localStorage. A personal view preference, not
 *                              something to share. Persisted so the view
 *                              survives a reload (Ch.4: "filters that persist").
 *   which rows are ticked   -> component state, cleared whenever the result set
 *                              changes (a page turn, a filter, a sort). Except
 *                              when "all matching" is on, where the selection is
 *                              the filter itself and survives paging.
 */

type Props = {
  rows: RegisterRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  facets: {
    statuses: string[];
    categories: string[];
    classes: string[];
  };
  customers: { id: string; name: string }[];
  sites: { id: string; name: string; customer_id: string }[];
  isAdmin: boolean;
  /** the filter, as the server read it — the bulk bar echoes it back for "all" */
  filter: RegisterFilter;
};

/** The state of the bulk bar's most recent action. */
const EMPTY: BulkResult = {};

export function RegisterTable({
  rows,
  total,
  page,
  pageCount,
  pageSize,
  facets,
  customers,
  sites,
  isAdmin,
  filter,
}: Props) {
  const router = useRouter();
  const params = useSearchParams();

  const sort = params.get('sort') ?? '';
  const dir = params.get('dir') === 'desc' ? 'desc' : 'asc';

  const [cols, setCols] = useState<ColumnKey[]>(DEFAULT_COLUMNS);
  const [colsLoaded, setColsLoaded] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);

  /** Ticked on this page. */
  const [selected, setSelected] = useState<Set<string>>(new Set());
  /**
   * "Every row matching the filter, on every page."
   *
   * Held as a flag rather than an id list. `excluded` are the rows the person
   * ticked back off after pressing it.
   */
  const [allMatching, setAllMatching] = useState(false);
  const [excluded, setExcluded] = useState<Set<string>>(new Set());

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

  // A ticked box that scrolls off the ends of a new result set is a bug waiting
  // to happen: the bulk bar would say "3 selected" and act on rows the person
  // can no longer see. Clear on any change of result set — but a page turn is
  // NOT a change of result set when "all matching" is on, and in that case the
  // selection is not these ids anyway.
  const rowsKey = useMemo(() => rows.map((r) => r.id).join(','), [rows]);
  useEffect(() => {
    setSelected(new Set());
  }, [rowsKey]);

  // The filter, as a stable string, so "the view changed" can be detected.
  const filterKey = useMemo(
    () => JSON.stringify(FILTER_KEYS.map((k) => filter[k] ?? null)),
    [filter]
  );
  // A filter or sort change invalidates an "all matching" selection: the set it
  // named no longer exists. Paging does not — that is the whole point.
  const viewKey = `${filterKey}|${sort}|${dir}`;
  useEffect(() => {
    setAllMatching(false);
    setExcluded(new Set());
  }, [viewKey]);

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
      // A filter or page-size change goes back to page 1: staying on page 7 of
      // a filter that now has 2 pages shows an empty table and looks broken.
      // A page turn is the only thing that should set `page` itself.
      if (name !== 'page') next.delete('page');
      router.replace(`/app${next.toString() ? `?${next}` : ''}`, { scroll: false });
    },
    [params, router]
  );

  function toggleSort(key: ColumnKey) {
    if (sort !== key) {
      const next = new URLSearchParams(params.toString());
      next.set('sort', key);
      next.delete('dir');
      next.delete('page');
      router.replace(`/app?${next}`, { scroll: false });
      return;
    }
    const next = new URLSearchParams(params.toString());
    if (dir === 'asc') next.set('dir', 'desc');
    else next.delete('dir');
    next.delete('page');
    router.replace(`/app?${next}`, { scroll: false });
  }

  function goToPage(n: number) {
    const next = new URLSearchParams(params.toString());
    if (n <= 1) next.delete('page');
    else next.set('page', String(n));
    router.replace(`/app${next.toString() ? `?${next}` : ''}`, { scroll: false });
  }

  const hasFilter = FILTER_KEYS.some((k) => params.get(k));

  /* ------------------------------------------------------- bulk selection -- */

  const pageIds = useMemo(() => rows.map((r) => r.id), [rows]);

  /**
   * How many rows are selected, as best the screen can know.
   *
   * With "all matching" on it is the total minus the exclusions — the server
   * has the real number and the action's reply reports it, but the bar needs a
   * number to say.
   */
  const selectedCount = allMatching
    ? Math.max(0, total - excluded.size)
    : selected.size;

  const allOnPageSelected = useMemo(() => {
    if (allMatching) return rows.every((r) => !excluded.has(r.id));
    return rows.length > 0 && selected.size === rows.length;
  }, [allMatching, excluded, rows, selected]);

  const someOnPageSelected = useMemo(() => {
    if (allMatching) return rows.some((r) => !excluded.has(r.id));
    return selected.size > 0;
  }, [allMatching, excluded, rows, selected]);

  function toggleAllOnPage() {
    if (allMatching) {
      // Everything is already in. Unticking the page excludes all of it.
      setExcluded((prev) => {
        const next = new Set(prev);
        if (allOnPageSelected) pageIds.forEach((id) => next.add(id));
        else pageIds.forEach((id) => next.delete(id));
        return next;
      });
      return;
    }
    setSelected(allOnPageSelected ? new Set() : new Set(pageIds));
  }

  function toggleOne(id: string) {
    if (allMatching) {
      setExcluded((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      });
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function selectAllMatching() {
    setAllMatching(true);
    setExcluded(new Set());
    setSelected(new Set());
  }

  function clearSelection() {
    setAllMatching(false);
    setExcluded(new Set());
    setSelected(new Set());
  }

  const isChecked = (id: string): boolean =>
    allMatching ? !excluded.has(id) : selected.has(id);

  /* -------------------------------------------------------- export links --- */

  const exportCols = cols.filter((k) => k !== 'photo').join(',');

  // The export query string is the SCREEN's query string plus the columns —
  // but NOT the page. "Export" means the whole filtered list; the page window
  // is a thing you are looking at, not a thing you are exporting.
  const exportQuery = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of [...FILTER_KEYS, 'sort', 'dir']) {
      const v = params.get(k);
      if (v) q.set(k, v);
    }
    q.set('cols', exportCols);
    return q.toString();
  }, [params, exportCols]);

  /** The ids to print, expressed the way the PDF route understands. */
  const pdfHref = useMemo(() => {
    if (allMatching) {
      // The filter names the set. Exclusions travel as their own parameter so
      // the route does not have to guess.
      const q = new URLSearchParams(exportQuery);
      if (excluded.size > 0) q.set('excludeIds', [...excluded].join(','));
      return `/api/register/pdf?${q.toString()}`;
    }
    return `/api/register/pdf?${exportQuery}&ids=${[...selected].join(',')}`;
  }, [allMatching, exportQuery, excluded, selected]);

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

      {/* The outcome of a bulk action.

          IN THE VIEWPORT, NOT IN THE FLOW — and that is the whole fix. It used
          to be a card at the top of the content; the person who had just ticked
          rows 150–151 had scrolled past it, so the sentence saying what happened
          rendered above the top edge of the screen. Measured with a real browser
          at a 420px viewport: top: -140px. The message was always written. It
          was never readable. See .notice-toast in globals.css. */}
      {notice?.ok || notice?.error ? (
        <NoticeToast notice={notice} onDismiss={() => setNotice(null)} />
      ) : null}

      {selectedCount > 0 ? (
        <BulkBar
          count={selectedCount}
          mode={allMatching ? 'all' : 'ids'}
          ids={allMatching ? [...excluded] : [...selected]}
          filter={filter}
          total={total}
          customers={customers}
          sites={sites}
          isAdmin={isAdmin}
          pdfHref={pdfHref}
          onClear={clearSelection}
          onDone={(r) => {
            setNotice(r);
            // Only on success. A refusal ("that selection is 30,000 assets",
            // "your role cannot change the customer") leaves the person needing
            // to act on the same rows — narrow the filter, pick a different
            // customer. Clearing the selection on a failure throws away the
            // work that produced it and makes them hunt for the same 200 rows.
            if (!r.error) clearSelection();
          }}
          onKeep={() => setNotice(null)}
        />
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
                      allOnPageSelected ? 'Clear the selection' : 'Select all rows'
                    }
                    checked={allOnPageSelected}
                    // A half-ticked box is how a person sees there is a
                    // selection further down the list. It is an ARIA state,
                    // not a CSS trick.
                    ref={(el) => {
                      if (el) el.indeterminate = someOnPageSelected && !allOnPageSelected;
                    }}
                    onChange={toggleAllOnPage}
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
                  className={isChecked(a.id) ? 'row-selected' : undefined}
                >
                  <td style={{ paddingRight: 0 }}>
                    <input
                      type="checkbox"
                      aria-label={`Select ${a.asset_tag}`}
                      checked={isChecked(a.id)}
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
                        <Link href="/app" style={{ textDecoration: 'underline' }}>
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

      {/* The "select all" prompt, under the table where the eye lands after
          ticking the header box. Only offered when there is a wider set to
          select — on a single page it would select exactly what the header box
          already selected. */}
      {!allMatching && total > rows.length && selected.size > 0 ? (
        <p className="sel-all">
          {selected.size === rows.length ? (
            <>
              All {rows.length} on this page are selected.{' '}
            </>
          ) : (
            <>
              {selected.size} selected on this page.{' '}
            </>
          )}
          <button type="button" className="linkish" onClick={selectAllMatching}>
            Select all {total.toLocaleString('en-GB')} matching this filter
          </button>
        </p>
      ) : null}

      {allMatching ? (
        <p className="sel-all" role="status">
          <strong>
            All {selectedCount.toLocaleString('en-GB')} assets matching this
            filter are selected
          </strong>
          {total > rows.length ? ', on every page' : ''}.
          {excluded.size > 0
            ? ` ${excluded.size} excluded.`
            : ' Unticking a row removes it from the selection.'}{' '}
          <button type="button" className="linkish" onClick={clearSelection}>
            Clear
          </button>
        </p>
      ) : null}

      <Pager
        page={page}
        pageCount={pageCount}
        pageSize={pageSize}
        total={total}
        rowsOnPage={rows.length}
        onGo={goToPage}
        onPageSize={(n) => setParam('pageSize', String(n))}
      />
    </>
  );
}

/* --------------------------------------------------------------- pager --- */

/**
 * The pager.
 *
 * Page numbers are the mechanism, so they are the thing on screen: first, last,
 * the current page and a window of three around it. A row of 1,000 tiny buttons
 * helps nobody.
 *
 * Note the button rather than a link for the page numbers: the whole view is in
 * the URL and router.replace() keeps the browser history clean, so a person
 * flicking through nine pages does not have to press Back nine times to leave.
 */
function Pager({
  page,
  pageCount,
  pageSize,
  total,
  rowsOnPage,
  onGo,
  onPageSize,
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  rowsOnPage: number;
  onGo: (n: number) => void;
  onPageSize: (n: number) => void;
}) {
  if (total === 0) return null;

  const first = (page - 1) * pageSize + 1;
  const last = first + rowsOnPage - 1;

  // Pages to show: 1, the current ±1, and the last — plus ellipses where a
  // number is missing.
  const wanted = new Set<number>([1, pageCount]);
  for (let i = page - 1; i <= page + 1; i++) {
    if (i >= 1 && i <= pageCount) wanted.add(i);
  }
  const numbers = [...wanted].sort((a, b) => a - b);

  const shown: (number | 'gap')[] = [];
  let prev = 0;
  for (const n of numbers) {
    if (prev && n - prev > 1) shown.push('gap');
    shown.push(n);
    prev = n;
  }

  return (
    <div className="pager" role="navigation" aria-label="Pages">
      <span className="pager-count">
        {first.toLocaleString('en-GB')}–{last.toLocaleString('en-GB')} of{' '}
        {total.toLocaleString('en-GB')}
      </span>

      <span style={{ flex: '1 1 auto' }} />

      <label className="pager-size">
        Rows
        <select
          className="reg-input reg-input-num"
          value={pageSize}
          onChange={(e) => onPageSize(Number(e.target.value))}
          aria-label="Rows per page"
        >
          {PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </select>
      </label>

      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => onGo(page - 1)}
        disabled={page <= 1}
      >
        ‹ Prev
      </button>

      {shown.map((n, i) =>
        n === 'gap' ? (
          <span key={`gap${i}`} className="pager-gap" aria-hidden="true">
            …
          </span>
        ) : (
          <button
            key={n}
            type="button"
            className={`btn btn-secondary pager-num${n === page ? ' pager-cur' : ''}`}
            onClick={() => onGo(n)}
            aria-current={n === page ? 'page' : undefined}
            aria-label={`Page ${n}`}
          >
            {n.toLocaleString('en-GB')}
          </button>
        )
      )}

      <button
        type="button"
        className="btn btn-secondary"
        onClick={() => onGo(page + 1)}
        disabled={page >= pageCount}
      >
        Next ›
      </button>
    </div>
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
    next.delete('page');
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
          next.delete('page');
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
  count,
  mode,
  ids,
  filter,
  total,
  customers,
  sites,
  isAdmin,
  pdfHref,
  onClear,
  onDone,
  onKeep,
}: {
  count: number;
  mode: 'ids' | 'all';
  /** the ticked ids, or — in 'all' mode — the ones ticked back off */
  ids: string[];
  filter: RegisterFilter;
  total: number;
  customers: Props['customers'];
  sites: Props['sites'];
  isAdmin: boolean;
  pdfHref: string;
  onClear: () => void;
  onDone: (r: BulkResult) => void;
  onKeep: () => void;
}) {
  const [open, setOpen] = useState<'none' | 'customer' | 'site'>('none');

  // A hidden input carries each id into the server action. In 'all' mode these
  // are the exclusions, and `mode=all` tells the server the rest of the story.
  const idInputs = ids.map((id) => (
    <input key={id} type="hidden" name="ids" value={id} />
  ));

  // The filter, so the server can rebuild "everything matching" for itself.
  const filterInputs =
    mode === 'all' ? (
      <>
        <input type="hidden" name="mode" value="all" />
        {FILTER_KEYS.map((k) => {
          const v = filter[k as keyof RegisterFilter];
          return v === undefined ? null : (
            <input key={k} type="hidden" name={`f_${k}`} value={String(v)} />
          );
        })}
      </>
    ) : null;

  // NO onSubmit = e.preventDefault() ON THIS FORM.
  //
  // It was here, and it silently disabled every button inside it. React
  // dispatches the onSubmit listener before its own form-action listener; by
  // the time the action listener runs, nativeEvent.defaultPrevented is true, so
  // React takes the "already handled elsewhere" branch and the server action is
  // never called. Proven with a headless browser on a minimal reproduction:
  // with onSubmit the action returned nothing; without it, the action ran. The
  // markup looked fine and nothing errored — the rows simply never reached the
  // work queue.
  //
  // Nothing is lost by removing it: React calls preventDefault() itself before
  // invoking a function formAction, so the form cannot natively submit. That is
  // the only job onSubmit was doing.

  return (
    <form
      className="bulk-bar"
      aria-label="Bulk actions on the selected assets"
    >
      <strong style={{ fontSize: 13, whiteSpace: 'nowrap' }}>
        {count.toLocaleString('en-GB')} selected
        {mode === 'all' ? (
          <span className="muted" style={{ fontWeight: 400 }}>
            {' '}
            of {total.toLocaleString('en-GB')}
          </span>
        ) : null}
      </strong>
      {idInputs}
      {filterInputs}

      <button type="button" className="btn btn-secondary" onClick={onClear}>
        Clear
      </button>

      <QueueForm onDone={onDone} />

      <a className="btn btn-secondary" href={pdfHref} target="_blank" rel="noopener">
        Print these {count.toLocaleString('en-GB')}
      </a>

      {isAdmin ? (
        <>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setOpen(open === 'customer' ? 'none' : 'customer')}
          >
            Change customer
          </button>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setOpen(open === 'site' ? 'none' : 'site')}
          >
            Change location
          </button>
        </>
      ) : (
        <span className="muted" style={{ fontSize: 12 }}>
          Changing customer or location is for administrators.
        </span>
      )}

      {open === 'customer' ? (
        <CustomerForm
          customers={customers}
          onDone={onDone}
          onCancel={() => setOpen('none')}
        />
      ) : null}
      {open === 'site' ? (
        <SiteForm sites={sites} onDone={onDone} onCancel={() => setOpen('none')} />
      ) : null}
    </form>
  );
}

/**
 * The result of a bulk action, pinned to the bottom of the viewport.
 *
 * It stays until it is dismissed or replaced — there is no timer. A sentence
 * that says what happened to two hundred statutory records is not a thing to
 * read in three seconds, and the spec's own rule about the offline queue
 * ("a designed screen, not a toast") applies with more force to the sentence
 * that tells you whether the queue was written at all.
 *
 * role="status" on success and role="alert" on failure, so a screen reader
 * hears the difference rather than hearing the same tone twice.
 */
function NoticeToast({
  notice,
  onDismiss,
}: {
  notice: { ok?: string; error?: string };
  onDismiss: () => void;
}) {
  const failed = Boolean(notice.error);
  const text = notice.error ?? notice.ok ?? '';
  return (
    <div
      className="notice-toast"
      role={failed ? 'alert' : 'status'}
      aria-live={failed ? 'assertive' : 'polite'}
      data-kind={failed ? 'error' : 'ok'}
    >
      <div className="notice-toast-body">
        {text}
        {/* A plain link, not router.push: the queue page is a server
            component and this makes the navigation a fresh request, so the
            count on the other side cannot be a cached one. */}
        {!failed && text.startsWith('Added ') ? (
          <>
            {' '}
            <Link href="/app/work-queue" style={{ textDecoration: 'underline' }}>
              See the work queue
            </Link>
          </>
        ) : null}
      </div>
      <button
        type="button"
        className="notice-toast-x"
        onClick={onDismiss}
        aria-label="Dismiss this message"
        title="Dismiss"
      >
        ×
      </button>
    </div>
  );
}

/**
 * Report an action's result to the page exactly once.
 *
 * WHY THIS IS NOT `if (state.ok || state.error) onDone(state)`.
 *
 * `onDone` is an inline arrow in the parent, so it is a NEW function on every
 * render of the register. `[state, onDone]` therefore re-runs the effect on
 * every render, and `onDone` calls setNotice() and usually clearSelection(),
 * which assigns fresh Sets — a fresh identity every time, so a fresh render,
 * so a fresh onDone. That is a render loop that stops only by accident: it
 * happens to end here because clearing the selection unmounts the form. Leave
 * it as it was and the same code is one small change away from pinning a core.
 *
 * The ref makes "have I already reported this exact result?" explicit. `state`
 * is a new object per action reply, so identity is exactly the right test —
 * two identical messages from two clicks are two different results and both
 * must be reported.
 */
function useReportOnce(state: BulkResult, onDone: (r: BulkResult) => void) {
  const reported = useRef<BulkResult | null>(null);
  useEffect(() => {
    if (state === reported.current) return;
    if (!state.ok && !state.error) return;
    reported.current = state;
    onDone(state);
  }, [state, onDone]);
}

function QueueForm({ onDone }: { onDone: (r: BulkResult) => void }) {
  const [state, action, pending] = useActionState(addToQueue, EMPTY);
  useReportOnce(state, onDone);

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
  useReportOnce(state, onDone);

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
  useReportOnce(state, onDone);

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
    </>
  );
}
