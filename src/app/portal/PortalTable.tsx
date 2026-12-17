'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  COLUMN_BY_KEY,
  formatDate,
  statusWord,
  type ColumnKey,
  type RegisterRow,
} from '@/lib/register-columns';
import {
  PORTAL_ALL,
  PORTAL_COLUMNS,
  PORTAL_STORAGE_KEY,
  PORTAL_OPTIONAL,
} from '@/lib/portal-columns';
import { PAGE_SIZES } from '@/lib/register-page';

/**
 * The customer's equipment list.
 *
 * Spec Ch.3 principle 5 in practice: the same table component, a different
 * column set and a different density. What is here is the sorting and filtering
 * the office asked for, applied to the customer's four columns.
 *
 * WHAT IS DELIBERATELY ABSENT
 *
 *   no checkboxes       — a customer does not bulk-act on their own equipment.
 *                         There is nothing for them to move or queue.
 *   no bulk bar         — same reason.
 *   no columns panel    — they get four things plus three optional, offered as
 *                         plain toggles. A dropdown panel with a reset button
 *                         is a desk tool; Ch.2 says assume a phone.
 *   no admin vocabulary — no category, no class, no SWL. Ch.4's "no columns
 *                         meaning nothing to them".
 *
 * Filtering is by search, status and location only, because those are the only
 * filters a customer has words for.
 */

type Props = {
  rows: RegisterRow[];
  total: number;
  page: number;
  pageCount: number;
  pageSize: number;
  statuses: string[];
  sites: { id: string; name: string }[];
};

export function PortalTable({
  rows,
  total,
  page,
  pageCount,
  pageSize,
  statuses,
  sites,
}: Props) {
  const router = useRouter();
  const params = useSearchParams();

  const sort = params.get('sort') ?? '';
  const dir = params.get('dir') === 'desc' ? 'desc' : 'asc';

  const [cols, setCols] = useState<ColumnKey[]>(PORTAL_COLUMNS);
  const [loaded, setLoaded] = useState(false);
  const [showOptions, setShowOptions] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PORTAL_STORAGE_KEY);
      if (raw) {
        const parsed: unknown = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const keys = parsed.filter(
            (k): k is ColumnKey =>
              typeof k === 'string' && PORTAL_ALL.includes(k as ColumnKey)
          );
          if (keys.length > 0) setCols(keys);
        }
      }
    } catch {
      // A corrupt preference is not worth a broken page. Fall back to the four.
    }
    setLoaded(true);
  }, []);

  useEffect(() => {
    if (!loaded) return;
    window.localStorage.setItem(PORTAL_STORAGE_KEY, JSON.stringify(cols));
  }, [cols, loaded]);

  const visible = useMemo(
    () => cols.filter((k) => k in COLUMN_BY_KEY).map((k) => COLUMN_BY_KEY[k]),
    [cols]
  );

  const setParam = useCallback(
    (name: string, value: string | null) => {
      const next = new URLSearchParams(params.toString());
      if (value === null || value === '') next.delete(name);
      else next.set(name, value);
      // A filter change goes back to page 1: sitting on page 4 of a search that
      // now has one page shows an empty list and reads like a fault.
      if (name !== 'page') next.delete('page');
      router.replace(`/portal${next.toString() ? `?${next}` : ''}`, {
        scroll: false,
      });
    },
    [params, router]
  );

  function goToPage(n: number) {
    const next = new URLSearchParams(params.toString());
    if (n <= 1) next.delete('page');
    else next.set('page', String(n));
    router.replace(`/portal${next.toString() ? `?${next}` : ''}`, { scroll: false });
  }

  function toggleSort(key: ColumnKey) {
    const next = new URLSearchParams(params.toString());
    if (sort !== key) {
      next.set('sort', key);
      next.delete('dir');
    } else if (dir === 'asc') {
      next.set('dir', 'desc');
    } else {
      next.delete('dir');
    }
    next.delete('page');
    router.replace(`/portal?${next}`, { scroll: false });
  }

  const hasFilter = ['q', 'siteId', 'status'].some((k) => params.get(k));

  const exportCols = cols.join(',');
  const exportQuery = useMemo(() => {
    const q = new URLSearchParams();
    for (const k of ['q', 'siteId', 'status', 'sort', 'dir']) {
      const v = params.get(k);
      if (v) q.set(k, v);
    }
    q.set('cols', exportCols);
    return q.toString();
  }, [params, exportCols]);

  return (
    <>
      <div className="reg-toolbar">
        <form
          className="reg-search"
          onSubmit={(e) => {
            e.preventDefault();
            const fd = new FormData(e.currentTarget);
            setParam('q', String(fd.get('q') ?? '').trim());
          }}
        >
          <input
            type="search"
            name="q"
            defaultValue={params.get('q') ?? ''}
            placeholder="Search your equipment"
            aria-label="Search your equipment"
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
          onChange={(e) => setParam('status', e.target.value)}
        >
          <option value="">Any status</option>
          {statuses.map((s) => (
            <option key={s} value={s}>
              {statusWord(s)}
            </option>
          ))}
        </select>

        {sites.length > 1 ? (
          <select
            className="reg-input"
            aria-label="Filter by location"
            value={params.get('siteId') ?? ''}
            onChange={(e) => setParam('siteId', e.target.value)}
          >
            <option value="">Any location</option>
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        ) : null}

        {hasFilter ? (
          <Link href="/portal" className="btn btn-secondary">
            Clear
          </Link>
        ) : null}

        <span style={{ flex: '1 1 auto' }} />

        <a className="btn btn-secondary" href={`/api/portal/export?format=csv&${exportQuery}`}>
          CSV
        </a>
        <a className="btn btn-secondary" href={`/api/portal/export?format=xlsx&${exportQuery}`}>
          Excel
        </a>
        <a
          className="btn btn-secondary"
          href={`/api/portal/pdf?${exportQuery}`}
          target="_blank"
          rel="noopener"
        >
          Print
        </a>

        {PORTAL_OPTIONAL.length > 0 ? (
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => setShowOptions(!showOptions)}
            aria-expanded={showOptions}
          >
            More columns
          </button>
        ) : null}
      </div>

      {showOptions ? (
        <div
          className="card"
          style={{
            padding: '10px 14px',
            marginBottom: 'var(--sp-3)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 16,
            alignItems: 'center',
          }}
        >
          <span className="muted" style={{ fontSize: 13 }}>
            Show as well:
          </span>
          {PORTAL_OPTIONAL.map((k) => (
            <label
              key={k}
              className="cols-item"
              style={{ padding: '2px 0' }}
            >
              <input
                type="checkbox"
                checked={cols.includes(k)}
                onChange={() => {
                  const has = cols.includes(k);
                  if (has) {
                    if (cols.length <= 1) return;
                    setCols(cols.filter((x) => x !== k));
                  } else {
                    // Keep the offered order, not the click order.
                    const next = new Set([...cols, k]);
                    setCols(PORTAL_ALL.filter((x) => next.has(x)));
                  }
                }}
              />
              {COLUMN_BY_KEY[k].header}
            </label>
          ))}
        </div>
      ) : null}

      <div className="card" style={{ overflow: 'hidden' }}>
        <div className="table-scroll">
          <table className="data">
            <thead>
              <tr>
                {visible.map((c) => (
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
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <tr key={a.id}>
                  {visible.map((c) => (
                    <Cell key={c.key} col={c.key} row={a} />
                  ))}
                </tr>
              ))}
              {rows.length === 0 ? (
                <tr>
                  <td
                    colSpan={visible.length}
                    style={{ padding: 40, textAlign: 'center' }}
                  >
                    <p style={{ margin: 0, fontWeight: 600 }}>
                      Nothing matches that search.
                    </p>
                    <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
                      {hasFilter ? (
                        <Link href="/portal" style={{ textDecoration: 'underline' }}>
                          Clear the search
                        </Link>
                      ) : (
                        'No equipment is recorded against this account yet.'
                      )}
                    </p>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </div>

      <PortalPager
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

/**
 * The pager, same shape as the register's — but the numbers are deliberately
 * restrained. Ch.2 says assume a phone: a strip of nine numbered buttons does
 * not survive a 380px screen, so the page numbers are the current page and its
 * neighbours only.
 */
function PortalPager({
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

  return (
    <div className="pager" role="navigation" aria-label="Pages">
      <span className="pager-count">
        {first.toLocaleString('en-GB')}–{last.toLocaleString('en-GB')} of{' '}
        {total.toLocaleString('en-GB')}
      </span>

      <span style={{ flex: '1 1 auto' }} />

      {pageCount > 1 ? (
        <>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onGo(page - 1)}
            disabled={page <= 1}
          >
            ‹ Prev
          </button>
          <span className="pager-count" aria-live="polite">
            Page {page.toLocaleString('en-GB')} of {pageCount.toLocaleString('en-GB')}
          </span>
          <button
            type="button"
            className="btn btn-secondary"
            onClick={() => onGo(page + 1)}
            disabled={page >= pageCount}
          >
            Next ›
          </button>
        </>
      ) : null}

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

function Cell({ col, row }: { col: ColumnKey; row: RegisterRow }) {
  switch (col) {
    case 'asset_tag':
      return (
        <td className="mono" style={{ fontWeight: 600 }}>
          {row.asset_tag}
        </td>
      );
    case 'description':
      return <td>{row.description}</td>;
    case 'status':
      return (
        <td>
          <span className={`pill pill-${row.status}`}>{statusWord(row.status)}</span>
        </td>
      );
    case 'next_due_at':
      return <td className="mono">{formatDate(row.next_due_at)}</td>;
    case 'site_name':
      return <td className="muted">{row.site_name ?? '—'}</td>;
    case 'last_examined_at':
      return <td className="mono muted">{formatDate(row.last_examined_at)}</td>;
    case 'serial_number':
      return <td className="mono">{row.serial_number ?? '—'}</td>;
    default:
      return <td className="muted">—</td>;
  }
}
