import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';

/**
 * The due and overdue board.
 *
 * Spec Ch.9: "What is due in 30/60/90 days, by customer and site. The
 * commercial engine of the business — booking work off the back of it."
 *
 * This is the screen the notification ladder exists to feed. The ladder
 * (migration 016) decides WHICH rung an asset has reached — 30 days before, then
 * 7 / 14 / 21 days overdue — and this page shows the same answer, so the office
 * and the customer never disagree about what is due.
 *
 * Two windows, one query. `due_rung_status()` returns only assets that have
 * crossed a rung; the 60/90-day horizon is broader than any rung, so it is read
 * straight from `assets`. The board groups both by customer, because that is
 * the unit a booking is made in: you ring a customer, not an asset.
 *
 * NO EMAIL IS SENT FROM HERE. There is no mail transport in this deployment yet
 * (Larkin, 17 Dec 2026: "email will be setup but not tonight"). The ladder is
 * installed and the board reads it; the sender is a scheduled job that is not
 * written. The page says so plainly rather than implying a reminder went out.
 */

type LadderRow = {
  asset_id: string;
  asset_tag: string;
  description: string;
  customer_id: string;
  customer_name: string;
  site_name: string | null;
  next_due_at: string;
  days_to_due: number;
  rung: string;
  kind: string;
  severity: string;
  subject: string;
  already_notified: boolean;
};

type HorizonRow = {
  id: string;
  asset_tag: string;
  description: string;
  customer_id: string;
  customer_name: string;
  site_name: string | null;
  next_due_at: string;
  days_to_due: number;
  status: string;
};

/** Days overdue as plain English: "14 days overdue", "due in 9 days", "due today". */
function whenText(days: number): string {
  if (days === 0) return 'due today';
  if (days < 0) return `${Math.abs(days)} days overdue`;
  return `due in ${days} ${Math.abs(days) === 1 ? 'day' : 'days'}`;
}

/** The three horizon buckets, in the order the office works them. */
const HORIZONS = [
  { key: '30', label: 'Due within 30 days', max: 30 },
  { key: '60', label: 'Days 31–60', max: 60 },
  { key: '90', label: 'Days 61–90', max: 90 },
] as const;

export default async function DueBoard() {
  const user = await requireStaff();
  const admin = isAdmin(user.role);
  const org = tenantOf(user).organisationId;

  // One round trip each: the ladder (which assets have crossed a rung) and the
  // forward horizon (what is coming). Both are tenant-scoped by RLS.
  const [ladder, horizon] = await withTenant(tenantOf(user), async (c) => {
    const l = await c.query<LadderRow>(
      `SELECT asset_id, asset_tag, description, customer_id, customer_name,
              site_name, to_char(next_due_at,'DD Mon YYYY') AS next_due_at,
              days_to_due, rung, kind, severity, subject, already_notified
         FROM due_rung_status($1)
        ORDER BY days_to_due ASC, asset_tag`,
      [org]
    );
    const h = await c.query<HorizonRow>(
      `SELECT a.id, a.asset_tag, a.description, a.customer_id,
              cu.name AS customer_name, s.name AS site_name,
              to_char(a.next_due_at,'DD Mon YYYY') AS next_due_at,
              (a.next_due_at - current_date) AS days_to_due,
              a.status
         FROM assets a
         JOIN customers cu ON cu.id = a.customer_id
         LEFT JOIN sites s ON s.id = a.site_id
        WHERE a.deleted_at IS NULL
          AND a.status <> 'out_of_service'
          AND a.next_due_at IS NOT NULL
          AND (a.next_due_at - current_date) BETWEEN 0 AND 90
        ORDER BY a.next_due_at ASC, a.asset_tag
        LIMIT 500`,
      []
    );
    return [l.rows, h.rows] as const;
  });

  // Group by customer — a booking is made per customer, so that is the unit.
  const overdue = ladder.filter((r) => r.kind === 'overdue');
  const comingDue = ladder.filter((r) => r.kind === 'coming_due');

  // Generic, so the grouped rows keep their own type (LadderRow) rather than
  // widening to the two fields the grouping actually needs.
  function byCustomer<T extends { customer_id: string; customer_name: string }>(
    rows: T[]
  ): { name: string; rows: T[] }[] {
    const map = new Map<string, { name: string; rows: T[] }>();
    for (const r of rows) {
      const hit = map.get(r.customer_id);
      if (hit) hit.rows.push(r);
      else map.set(r.customer_id, { name: r.customer_name, rows: [r] });
    }
    return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  const overdueByCustomer = byCustomer(overdue);
  const comingByCustomer = byCustomer(comingDue);

  const buckets = HORIZONS.map((h) => ({
    label: h.label,
    rows: horizon.filter(
      (r) =>
        r.days_to_due <= h.max &&
        (h.max === 30 || r.days_to_due > (h.max === 60 ? 30 : 60))
    ),
  }));

  const nothing = ladder.length === 0 && horizon.length === 0;

  return (
    <Shell nav={staffNav(user)} title="Due & overdue" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Due &amp; overdue
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 6, maxWidth: '68ch' }}>
        What has crossed a reminder rung, and what is coming in the next 90 days —
        grouped by customer, because that is who you ring.
      </p>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20, maxWidth: '68ch' }}>
        Nothing is emailed yet: the ladder is installed and this page reads it,
        but the mail transport is not configured. Treat these as a work list,
        not a sent history.
      </p>

      {nothing ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>Nothing due, nothing overdue.</p>
          <p className="muted" style={{ marginTop: 8 }}>
            No asset in this organisation is inside a rung or inside 90 days.
          </p>
        </div>
      ) : null}

      {/* ------------------------------------------------------ overdue ---
          Overdue first. It is the legal position, and the one thing on this
          page that cannot wait for a booking round. */}
      {overdue.length > 0 ? (
        <section style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px' }}>
            Overdue
            <span
              className="pill pill-overdue"
              style={{ marginLeft: 10, verticalAlign: 'middle' }}
            >
              {overdue.length}
            </span>
          </h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
            The thorough examination date has passed. Each asset shows the
            highest rung it has reached — one rung per asset, so one reminder
            per run, never three.
          </p>

          {overdueByCustomer.map((g) => (
            <div key={g.name} className="card" style={{ marginBottom: 14, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '10px 14px',
                  borderBottom: '1px solid var(--border)',
                  fontWeight: 700,
                  fontSize: 14,
                  background: 'var(--surface-sunken)',
                }}
              >
                {g.name}
                <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                  {g.rows.length} {g.rows.length === 1 ? 'asset' : 'assets'}
                </span>
              </div>
              <table className="data">
                <thead>
                  <tr>
                    <th>Tag</th>
                    <th>Description</th>
                    <th>Site</th>
                    <th>Due</th>
                    <th>Overdue by</th>
                    <th>Rung</th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.asset_id}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        <Link
                          href={`/app/assets/${r.asset_id}`}
                          style={{ textDecoration: 'underline' }}
                        >
                          {r.asset_tag}
                        </Link>
                      </td>
                      <td>{r.description}</td>
                      <td className="muted">{r.site_name ?? '—'}</td>
                      <td className="mono">{r.next_due_at}</td>
                      <td className="mono">{Math.abs(r.days_to_due)} days</td>
                      <td>
                        <span
                          className={
                            r.severity === 'critical'
                              ? 'pill pill-overdue'
                              : 'pill pill-due_soon'
                          }
                          title={r.subject}
                        >
                          {r.rung.replace('overdue_', '')} day
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ) : null}

      {/* -------------------------------------------------- coming due ---- */}
      {comingDue.length > 0 ? (
        <section style={{ marginBottom: 28 }}>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px' }}>
            Coming due — 30 day reminder
            <span
              className="pill pill-due_soon"
              style={{ marginLeft: 10, verticalAlign: 'middle' }}
            >
              {comingDue.length}
            </span>
          </h2>
          <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
            Inside 30 days of the next examination. This is the window to book
            the work in.
          </p>

          {comingByCustomer.map((g) => (
            <div key={g.name} className="card" style={{ marginBottom: 14, overflow: 'hidden' }}>
              <div
                style={{
                  padding: '10px 14px',
                  borderBottom: '1px solid var(--border)',
                  fontWeight: 700,
                  fontSize: 14,
                  background: 'var(--surface-sunken)',
                }}
              >
                {g.name}
                <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                  {g.rows.length} {g.rows.length === 1 ? 'asset' : 'assets'}
                </span>
              </div>
              <table className="data">
                <thead>
                  <tr>
                    <th>Tag</th>
                    <th>Description</th>
                    <th>Site</th>
                    <th>Due</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {g.rows.map((r) => (
                    <tr key={r.asset_id}>
                      <td className="mono" style={{ fontWeight: 600 }}>
                        <Link
                          href={`/app/assets/${r.asset_id}`}
                          style={{ textDecoration: 'underline' }}
                        >
                          {r.asset_tag}
                        </Link>
                      </td>
                      <td>{r.description}</td>
                      <td className="muted">{r.site_name ?? '—'}</td>
                      <td className="mono">{r.next_due_at}</td>
                      <td className="mono">{whenText(r.days_to_due)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </section>
      ) : null}

      {/* ------------------------------------------------ 60/90 horizon --- */}
      <section>
        <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 4px' }}>
          The next 90 days
        </h2>
        <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
          Beyond the 30-day rung there is no reminder — this is the booking
          horizon, not a chase list.
        </p>

        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="data">
            <thead>
              <tr>
                <th>Window</th>
                <th style={{ textAlign: 'right' }}>Assets</th>
                <th>Customers</th>
              </tr>
            </thead>
            <tbody>
              {buckets.map((b) => (
                <tr key={b.label}>
                  <td style={{ fontWeight: 600 }}>{b.label}</td>
                  <td className="mono" style={{ textAlign: 'right' }}>
                    {b.rows.length}
                  </td>
                  <td className="muted">
                    {b.rows.length === 0
                      ? '—'
                      : [...new Set(b.rows.map((r) => r.customer_name))]
                          .sort()
                          .join(', ')}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </Shell>
  );
}
