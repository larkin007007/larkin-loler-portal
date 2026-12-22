import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { certificateStorageIsDurable } from '@/lib/storage';
import { approveInspection, returnInspection } from './actions';

type Row = {
  inspection_id: string;
  asset_tag: string;
  description: string;
  customer_name: string;
  examiner_name: string;
  result: string;
  certificate_state: string;
  /** The number the portal issued when the examination was recorded. */
  report_number: string | null;
  examined_at: string;
  origin: string;
  captured_at: string | null;
  client_uuid: string | null;
  certificate_document_id: string | null;
  certificate_bytes: number | null;
  certificate_filename: string | null;
};

type Props = {
  searchParams: Promise<{
    issued?: string;
    status?: string;
    issue?: string;
  }>;
};

export default async function InspectionsPage({ searchParams }: Props) {
  const user = await requireStaff();
  const admin = isAdmin(user.role);
  const flash = await searchParams;
  const ephemeral = !certificateStorageIsDurable();

  const rows = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT i.id AS inspection_id,
              a.asset_tag, a.description,
              cu.name AS customer_name,
              u.name  AS examiner_name,
              i.result, i.origin,
              i.report_number,
              to_char(i.examined_at,'DD Mon YYYY HH24:MI') AS examined_at,
              to_char(i.captured_at,'DD Mon YYYY HH24:MI') AS captured_at,
              i.client_uuid,
              cs.certificate_state,
              d.id AS certificate_document_id,
              d.bytes AS certificate_bytes,
              d.filename AS certificate_filename
         FROM inspections i
         JOIN assets a        ON a.id = i.asset_id
         JOIN customers cu    ON cu.id = i.customer_id
         JOIN users u         ON u.id = i.examiner_id
         JOIN inspection_certificate_state cs ON cs.inspection_id = i.id
         LEFT JOIN LATERAL (
           SELECT id, bytes, filename FROM documents
            WHERE owner_inspection_id = i.id
              AND document_type = 'certificate'
              AND deleted_at IS NULL
            ORDER BY ingested_at DESC
            LIMIT 1
         ) d ON true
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

      {ephemeral && (
        <div
          className="banner"
          role="alert"
          style={{ marginBottom: 20, display: 'block' }}
        >
          <strong>Certificates cannot be issued yet.</strong>{' '}
          <span className="muted">
            File storage is on the temporary local driver, so a certificate PDF
            would be written to a filesystem that is wiped on the next deploy.
            Approving is refused until object storage is configured — set{' '}
            <code className="mono">STORAGE_DRIVER=s3</code> and the bucket
            credentials. Your examinations are safe and stay in this queue.
          </span>
        </div>
      )}

      {flash.issued && (
        <div
          className="card"
          style={{
            padding: '12px 16px',
            marginBottom: 20,
            borderLeft: '4px solid var(--st-in-text, #0a7a45)',
          }}
        >
          <strong>Certificate {flash.issued} issued.</strong>{' '}
          <span className="muted">
            The PDF is stored and the asset register now shows{
              flash.status ? ` ${flash.status.replace(/_/g, ' ')}` : ' the new due date'
            }.
          </span>
        </div>
      )}

      {flash.issue && (
        <div
          className="card"
          style={{
            padding: '12px 16px',
            marginBottom: 20,
            borderLeft: '4px solid var(--st-oos-text, #b3261e)',
          }}
        >
          <strong>Nothing was issued.</strong>{' '}
          <span className="muted">
            {flash.issue.startsWith('already_issued')
              ? 'A certificate already exists for this examination — a second one is never created.'
              : flash.issue === 'inspection_not_found'
                ? 'That examination could not be found.'
                : flash.issue === 'lost_the_race'
                  ? 'Another administrator approved it at the same moment.'
                  : flash.issue === 'storage_not_persistent'
                    ? 'File storage is not configured for a live deployment, so the certificate’s bytes could not be kept. Nothing was written and the examination is still waiting.'
                    : flash.issue.startsWith('storage_unavailable')
                      ? 'The object store refused the write, so no certificate bytes were saved. Nothing was recorded and the examination is still waiting. Open Documents → Test storage to see which setting is wrong.'
                      : `Reason: ${flash.issue}`}
          </span>
        </div>
      )}

      {awaiting.length > 0 && (
        <div className="card" style={{ overflow: 'hidden', marginBottom: 28 }}>
          <table className="data">
            <thead>
              <tr>
                <th>Report</th>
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
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {r.report_number ?? '—'}
                  </td>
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
                  <th>Report</th>
                  <th>Asset</th>
                  <th>Customer</th>
                  <th>Result</th>
                  <th>Examined</th>
                  <th>State</th>
                  <th>Certificate</th>
                </tr>
              </thead>
              <tbody>
                {decided.map((r) => (
                  <tr key={r.inspection_id}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {r.report_number ?? '—'}
                    </td>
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
                    <td>
                      {r.certificate_document_id ? (
                        <span style={{ display: 'inline-flex', gap: 6 }}>
                          {/* View opens the PDF in the browser's viewer, where
                              the Print button prints the served file. */}
                          <a
                            className="btn btn-secondary"
                            style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                            href={`/api/certificates/${r.certificate_document_id}?inline=1`}
                            target="_blank"
                            rel="noopener"
                          >
                            View
                          </a>
                          <a
                            className="btn btn-secondary"
                            style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                            href={`/api/certificates/${r.certificate_document_id}`}
                          >
                            Download PDF
                          </a>
                        </span>
                      ) : r.certificate_state === 'issued' ? (
                        // Cannot happen through the app any more; if it is seen
                        // there is a real inconsistency in the register.
                        <span
                          className="muted"
                          style={{ fontSize: 12, color: 'var(--st-oos-text, #b3261e)' }}
                        >
                          NO DOCUMENT
                        </span>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>
                          —
                        </span>
                      )}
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
