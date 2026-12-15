import { Shell } from '@/components/Shell';
import { requireUser, tenantOf, isStaff } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { withTenant } from '@/lib/db';

type Cert = {
  asset_tag: string;
  description: string;
  result: string;
  certificate_state: string;
  examined_at: string;
  document_id: string | null;
  filename: string | null;
};

export default async function CertificatesPage() {
  const user = await requireUser();
  if (isStaff(user.role)) redirect('/app');

  const certs = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT a.asset_tag, a.description, i.result,
              cs.certificate_state,
              to_char(i.examined_at,'DD Mon YYYY') AS examined_at,
              d.id     AS document_id,
              d.filename AS filename
         FROM inspections i
         JOIN assets a ON a.id = i.asset_id
         JOIN inspection_certificate_state cs ON cs.inspection_id = i.id
         LEFT JOIN LATERAL (
           SELECT id, filename FROM documents
            WHERE owner_inspection_id = i.id
              AND document_type = 'certificate'
              AND deleted_at IS NULL
            ORDER BY ingested_at DESC
            LIMIT 1
         ) d ON true
        ORDER BY i.examined_at DESC
        LIMIT 200`
    );
    return rows as Cert[];
  });

  const issued = certs.filter((c) => c.certificate_state === 'issued');
  const pending = certs.filter((c) => c.certificate_state !== 'issued');

  const nav = [
    { href: '/portal', label: 'Your equipment' },
    { href: '/portal/certificates', label: 'Certificates' },
  ];

  return (
    <Shell nav={nav} title="Certificates" scope="customer">
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Reports &amp; certificates
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
        A certificate is available once the office has approved the examination.
      </p>

      {issued.length > 0 && (
        <>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 10px' }}>
            Issued
          </h2>
          <div className="card" style={{ overflow: 'hidden', marginBottom: 24 }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Examined</th>
                  <th>Result</th>
                  <th>State</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {issued.map((c, i) => (
                  <tr key={i}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {c.asset_tag}
                    </td>
                    <td className="mono">{c.examined_at}</td>
                    <td>{c.result.replace(/_/g, ' ')}</td>
                    <td>
                      <span className="pill pill-in_test">issued</span>
                    </td>
                    <td>
                      {c.document_id ? (
                        <a
                          className="btn btn-secondary"
                          style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                          href={`/api/certificates/${c.document_id}`}
                        >
                          Download PDF
                        </a>
                      ) : (
                        <span className="muted" style={{ fontSize: 12 }}>
                          Not on file — contact the office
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

      {pending.length > 0 && (
        <>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 10px' }}>
            Awaiting approval
          </h2>
          <div className="card" style={{ overflow: 'hidden' }}>
            <table className="data">
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Examined</th>
                  <th>State</th>
                </tr>
              </thead>
              <tbody>
                {pending.map((c, i) => (
                  <tr key={i}>
                    <td className="mono" style={{ fontWeight: 600 }}>
                      {c.asset_tag}
                    </td>
                    <td className="mono">{c.examined_at}</td>
                    <td>
                      <span
                        className="pill"
                        style={{
                          background: 'var(--st-due-bg)',
                          borderColor: 'var(--st-due-border)',
                          color: 'var(--st-due-text)',
                        }}
                      >
                        {c.certificate_state.replace(/_/g, ' ')}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {certs.length === 0 && (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>No examinations yet.</p>
        </div>
      )}
    </Shell>
  );
}
