import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { approveInspection, returnInspection } from './actions';

type Row = {
  inspection_id: string;
  asset_tag: string;
  description: string;
  customer_name: string;
  examiner_name: string;
  result: string;
  certificate_state: string;
  examined_at: string;
  origin: string;
  captured_at: string | null;
  client_uuid: string | null;
};

export default async function InspectionsPage() {
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  const rows = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT i.id AS inspection_id,
              a.asset_tag, a.description,
              cu.name AS customer_name,
              u.name  AS examiner_name,
              i.result, i.origin,
              to_char(i.examined_at,'DD Mon YYYY HH24:MI') AS examined_at,
              to_char(i.captured_at,'DD Mon YYYY HH24:MI') AS captured_at,
              i.client_uuid,
              cs.certificate_state
         FROM inspections i
         JOIN assets a        ON a.id = i.asset_id
         JOIN customers cu    ON cu.id = i.customer_id
         JOIN users u         ON u.id = i.examiner_id
         JOIN inspection_certificate_state cs ON cs.inspection_id = i.id
        ORDER BY i.examined_at DESC
        LIMIT 200`
    );
    return rows as Row[];
  });

  const awaiting = rows.filter((r) => r.certificate_state === 'awaiting_approval');
  const decided = rows.filter((r) => r.certificate_state !== 'awaiting_approval');

  const nav = [
    { href: '/app', label: 'Asset register' },
    { href: '/app/examine', label: 'Capture examination' },
    { href: '/app/queue', label: 'Upload queue' },
    { href: '/app/inspections', label: 'Awaiting approval' },
    ...(admin ? [{ href: '/app/customers', label: 'Customers & users' }] : []),
  ];

  return (
    <Shell nav={nav} title="Inspections" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Awaiting approval
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 8 }}>
        An examination captured offline is queued on the device. When it syncs
        it arrives here, and only becomes a certificate once an administrator
        approves it.
      </p>
      <p className="muted" style={{ marginBottom: 20 }}>
        {awaiting.length} awaiting · {decided.length} decided
      </p>

      {awaiting.length > 0 && (
        <div className="card" style={{ overflow: 'hidden', marginBottom: 28 }}>
          <table className="data">
            <thead>
              <tr>
                <th>Asset</th>
                <th>Customer</th>
                <th>Examiner</th>
                <th>Result</th>
                <th>Examined</th>
                <th>Origin</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {awaiting.map((r) => (
                <tr key={r.inspection_id}>
                  <td>
                    <div className="mono" style={{ fontWeight: 600 }}>
                      {r.asset_tag}
                    </div>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {r.description}
                    </div>
                  </td>
                  <td>{r.customer_name}</td>
                  <td>{r.examiner_name}</td>
                  <td>{r.result.replace(/_/g, ' ')}</td>
                  <td className="mono">{r.captured_at ?? r.examined_at}</td>
                  <td>
                    <span
                      style={{
                        fontSize: 11,
                        padding: '2px 6px',
                        borderRadius: 4,
                        background:
                          r.origin === 'offline_queue'
                            ? 'var(--st-due-bg)'
                            : 'var(--surface-sunken)',
                        color:
                          r.origin === 'offline_queue'
                            ? 'var(--st-due-text)'
                            : 'var(--text-muted)',
                      }}
                    >
                      {r.origin === 'offline_queue' ? 'offline queue' : 'online'}
                    </span>
                  </td>
                  <td style={{ display: 'flex', gap: 8 }}>
                    {admin ? (
                      <>
                        <form action={approveInspection}>
                          <input type="hidden" name="id" value={r.inspection_id} />
                          <button className="btn btn-primary" style={{ height: 32, fontSize: 12 }}>
                            Approve
                          </button>
                        </form>
                        <form action={returnInspection}>
                          <input type="hidden" name="id" value={r.inspection_id} />
                          <button className="btn btn-secondary" style={{ height: 32, fontSize: 12 }}>
                            Return
                          </button>
                        </form>
                      </>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>
                        Administrator review
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {decided.length > 0 && (
        <>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: '0 0 10px' }}>
            Decided
          </h2>
          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Customer</th>
                  <th>Result</th>
                  <th>Examined</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {decided.map((r) => (
                  <tr key={r.inspection_id}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {r.asset_tag}
                    </td>
                    <td>{r.customer_name}</td>
                    <td>{r.result.replace(/_/g, ' ')}</td>
                    <td className="mono">{r.examined_at}</td>
                    <td>
                      <span
                        className={`pill ${r.certificate_state === 'issued' ? 'pill-in_test' : 'pill-overdue'}`}
                      >
                        {r.certificate_state}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {rows.length === 0 && (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>Nothing to review.</p>
          <p className="muted" style={{ marginTop: 8 }}>
            Examinations appear here as soon as they upload.
          </p>
        </div>
      )}
    </Shell>
  );
}
