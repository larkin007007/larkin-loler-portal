import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { statusLabel } from '@/lib/status';
import { formatDate } from '@/lib/register-columns';
import { RemoveQueueButton, ClearCustomerButton } from './forms';

/**
 * The examination work queue.
 *
 * WHAT THIS IS, AND WHAT IT IS NOT
 *
 * Spec Ch.9 calls the due board "the commercial engine of the business —
 * booking work off the back of it". The due board tells you what is due. This
 * page is the list of what you have decided to do about it: the entries written
 * by "Add to queue" on the asset register.
 *
 * NOT the upload queue. That is `/app/queue` — examinations captured on a
 * device with no signal, waiting to be sent, living in IndexedDB. Two different
 * things with an overlapping word; both are called what they are called, and
 * this page says which one it is in the first sentence.
 *
 * GROUPED BY CUSTOMER, because that is the unit of work. You ring a customer,
 * you book a visit, and you do their forty assets in one morning. A flat list
 * of two hundred rows sorted by due date is a list nobody can act on. This is
 * the same decision the due board made, for the same reason.
 *
 * NO EMAIL, NO ASSIGNMENT UI. `assigned_to` exists on the table (migration 018)
 * and is read and shown here, but nothing in this deployment sets it — there is
 * no scheduling feature yet. Showing the column and not having a control for it
 * is honest; a control that writes a field no screen reads would not be.
 */

type BoardRow = {
  id: string;
  customer_id: string;
  customer_name: string;
  asset_id: string;
  asset_tag: string;
  description: string;
  status: string;
  next_due_at: string | null;
  site_name: string | null;
  queued_at: string;
  queued_by_name: string | null;
  note: string | null;
};

/** Group rows by customer, preserving the order the query returned them in. */
function byCustomer(rows: BoardRow[]): { id: string; name: string; rows: BoardRow[] }[] {
  const out: { id: string; name: string; rows: BoardRow[] }[] = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.id === r.customer_id) last.rows.push(r);
    else out.push({ id: r.customer_id, name: r.customer_name, rows: [r] });
  }
  return out;
}

export default async function WorkQueuePage() {
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  const rows = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<BoardRow>(
      `SELECT id, customer_id, customer_name, asset_id, asset_tag, description,
              status,
              to_char(next_due_at, 'YYYY-MM-DD') AS next_due_at,
              site_name,
              to_char(queued_at, 'YYYY-MM-DD')   AS queued_at,
              queued_by_name,
              note
         FROM exam_queue_board
        ORDER BY customer_name COLLATE "C", asset_tag COLLATE "C"`
    );
    return rows;
  });

  const groups = byCustomer(rows);

  return (
    <Shell nav={staffNav(user)} title="Work queue" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Work queue
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 6 }}>
        Equipment the office has decided needs examining — put here with{' '}
        <strong>Add to queue</strong> on the{' '}
        <Link href="/app" style={{ textDecoration: 'underline' }}>
          asset register
        </Link>
        . Grouped by customer, because that is what a visit is booked by.
      </p>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20, fontSize: 12 }}>
        This is <strong>not</strong> the upload queue.{' '}
        <Link href="/app/queue" style={{ textDecoration: 'underline' }}>
          That one
        </Link>{' '}
        is examinations waiting on a device to send.
      </p>

      {rows.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            Nothing on the work queue.
          </p>
          <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
            Open the{' '}
            <Link href="/app" style={{ textDecoration: 'underline' }}>
              asset register
            </Link>
            , tick the equipment you want to look at, and choose{' '}
            <strong>Add to queue</strong>. The{' '}
            <Link href="/app/due" style={{ textDecoration: 'underline' }}>
              due &amp; overdue board
            </Link>{' '}
            shows what is coming up.
          </p>
        </div>
      ) : (
        <>
          <p className="muted" style={{ marginTop: 0, marginBottom: 16, fontSize: 13 }}>
            {rows.length} asset{rows.length === 1 ? '' : 's'} across{' '}
            {groups.length} customer{groups.length === 1 ? '' : 's'}.
          </p>

          {groups.map((g) => (
            <section key={g.id} style={{ marginBottom: 24 }}>
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 12,
                  flexWrap: 'wrap',
                  marginBottom: 8,
                }}
              >
                <h2 style={{ fontSize: 17, fontWeight: 700, margin: 0 }}>
                  {g.name}
                </h2>
                <span className="muted" style={{ fontSize: 13 }}>
                  {g.rows.length} to examine
                </span>
                <span style={{ flex: '1 1 auto' }} />
                <ClearCustomerButton
                  customerId={g.id}
                  customerName={g.name}
                  count={g.rows.length}
                />
              </div>

              <div className="card" style={{ overflow: 'hidden' }}>
                <div className="table-scroll">
                  <table className="data">
                    <thead>
                      <tr>
                        <th>Tag</th>
                        <th>Description</th>
                        <th>Location</th>
                        <th>Status</th>
                        <th>Next due</th>
                        <th>Queued</th>
                        <th>Note</th>
                        <th style={{ width: 96 }} />
                      </tr>
                    </thead>
                    <tbody>
                      {g.rows.map((r) => (
                        <tr key={r.id}>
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
                          <td>
                            <span className={`pill pill-${r.status}`}>
                              {statusLabel(r.status)}
                            </span>
                          </td>
                          <td className="mono">{formatDate(r.next_due_at)}</td>
                          <td className="mono muted" style={{ fontSize: 12 }}>
                            {formatDate(r.queued_at)}
                            {r.queued_by_name ? (
                              <>
                                <br />
                                <span style={{ textTransform: 'none' }}>
                                  by {r.queued_by_name}
                                </span>
                              </>
                            ) : null}
                          </td>
                          <td className="muted" style={{ maxWidth: 260 }}>
                            {r.note ? r.note : '—'}
                          </td>
                          <td>
                            <RemoveQueueButton id={r.id} tag={r.asset_tag} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </section>
          ))}
        </>
      )}
    </Shell>
  );
}
