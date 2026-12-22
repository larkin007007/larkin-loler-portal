import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';

/**
 * The certificate register.
 *
 * Spec Ch.9, "Certificate register": "All issued certificates, filterable by
 * customer, date, examiner, result. Includes a 'superseded' state."
 *
 * A certificate is a row in `documents` of type `certificate`, owned by the
 * inspection that produced it — that is how Ch.15 models it, and how
 * src/lib/issue.ts writes it. So the register is a read over documents joined
 * to the inspection, the asset, the customer and the examiner.
 *
 * On "superseded": corrections are modelled as a new inspection row carrying
 * `supersedes_id` (Ch.12). Nothing is ever edited or deleted, so a certificate
 * is superseded precisely when some other inspection names this one as the
 * record it replaces. That is a derived property, not a stored flag — which
 * means it cannot fall out of step with the record it describes.
 */

type Filters = {
  customer?: string;
  from?: string;
  to?: string;
  examiner?: string;
  result?: string;
  show?: string;
};

type Row = {
  document_id: string;
  inspection_id: string;
  asset_id: string;
  asset_tag: string;
  description: string;
  customer_name: string;
  examiner_name: string;
  result: string;
  reference: string;
  /** The portal-issued report number, e.g. LET010028/1. */
  report_number: string | null;
  issued_on: string;
  filenames: string;
  bytes: number;
  superseded_by: string | null;
};

function isoDate(s: string | undefined): string | null {
  return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

export default async function CertificatesPage({
  searchParams,
}: {
  searchParams: Promise<Filters>;
}) {
  const user = await requireStaff();
  const admin = isAdmin(user.role);
  const f = await searchParams;

  const from = isoDate(f.from);
  const to = isoDate(f.to);
  const customer = f.customer && /^[0-9a-f-]{36}$/i.test(f.customer) ? f.customer : null;
  const examiner = f.examiner && /^[0-9a-f-]{36}$/i.test(f.examiner) ? f.examiner : null;
  const result =
    f.result && ['pass', 'pass_defects', 'fail'].includes(f.result) ? f.result : null;
  const showSuperseded = f.show === 'all';

  const { rows, customers, examiners } = await withTenant(tenantOf(user), async (c) => {
    // Bind every filter as a parameter. Nothing is string-concatenated.
    const where: string[] = [
      `d.document_type = 'certificate'`,
      `d.deleted_at IS NULL`,
    ];
    const args: unknown[] = [];

    if (customer) {
      args.push(customer);
      where.push(`i.customer_id = $${args.length}`);
    }
    if (examiner) {
      args.push(examiner);
      where.push(`i.examiner_id = $${args.length}`);
    }
    if (result) {
      args.push(result);
      where.push(`i.result = $${args.length}`);
    }
    if (from) {
      args.push(from);
      where.push(`i.examined_at >= $${args.length}::date`);
    }
    if (to) {
      args.push(to);
      where.push(`i.examined_at < ($${args.length}::date + interval '1 day')`);
    }
    if (!showSuperseded) {
      where.push(
        `NOT EXISTS (SELECT 1 FROM inspections x WHERE x.supersedes_id = i.id)`
      );
    }

    const r = await c.query(
      `SELECT d.id AS document_id, i.id AS inspection_id, i.asset_id,
              a.asset_tag, a.description,
              cu.name AS customer_name,
              u.name  AS examiner_name,
              i.result,
              upper(substr(i.id::text, 1, 8)) AS reference,
              i.report_number,
              to_char(ra.created_at, 'DD Mon YYYY') AS issued_on,
              d.filename AS filenames, d.bytes,
              (SELECT x.id FROM inspections x WHERE x.supersedes_id = i.id LIMIT 1) AS superseded_by
         FROM documents d
         JOIN inspections i    ON i.id = d.owner_inspection_id
         JOIN assets a         ON a.id = i.asset_id
         JOIN customers cu     ON cu.id = i.customer_id
         JOIN users u          ON u.id = i.examiner_id
         LEFT JOIN LATERAL (
           SELECT created_at FROM inspection_reviews ir
            WHERE ir.inspection_id = i.id AND ir.decision = 'approved'
            ORDER BY ir.created_at DESC LIMIT 1
         ) ra ON true
        WHERE ${where.join(' AND ')}
        ORDER BY i.examined_at DESC
        LIMIT 300`,
      args
    );

    const cu = await c.query(`SELECT id, name FROM customers ORDER BY name`);
    const ex = await c.query(
      `SELECT id, name FROM users
        WHERE role IN ('platform_admin','admin','examiner')
        ORDER BY name`
    );

    return {
      rows: r.rows as Row[],
      customers: cu.rows as { id: string; name: string }[],
      examiners: ex.rows as { id: string; name: string }[],
    };
  });

  const qs = (patch: Partial<Filters>) => {
    const p = new URLSearchParams();
    const merged = { ...f, ...patch };
    for (const [k, v] of Object.entries(merged)) {
      if (v) p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `/app/certificates?${s}` : '/app/certificates';
  };

  const filtered = Boolean(customer || examiner || result || from || to);

  return (
    <Shell nav={staffNav(user)} title="Certificates" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>Certificate register</h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 16 }}>
        Every certificate issued, newest examination first. A certificate is never
        edited or deleted — a correction produces a new record that supersedes
        the old one, and the old one stays here.
      </p>

      {/* ---- filters ---- */}
      <form
        method="get"
        className="card"
        style={{
          padding: 16,
          marginBottom: 18,
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
          gap: 12,
          alignItems: 'end',
        }}
      >
        <div className="field">
          <label htmlFor="f-customer">Customer</label>
          <select id="f-customer" name="customer" defaultValue={customer ?? ''}>
            <option value="">All customers</option>
            {customers.map((cu) => (
              <option key={cu.id} value={cu.id}>
                {cu.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="f-examiner">Examiner</label>
          <select id="f-examiner" name="examiner" defaultValue={examiner ?? ''}>
            <option value="">All examiners</option>
            {examiners.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </div>

        <div className="field">
          <label htmlFor="f-result">Result</label>
          <select id="f-result" name="result" defaultValue={result ?? ''}>
            <option value="">Any result</option>
            <option value="pass">Pass</option>
            <option value="pass_defects">Pass with defects</option>
            <option value="fail">Fail</option>
          </select>
        </div>

        <div className="field">
          <label htmlFor="f-from">Examined from</label>
          <input id="f-from" name="from" type="date" defaultValue={from ?? ''} />
        </div>

        <div className="field">
          <label htmlFor="f-to">Examined to</label>
          <input id="f-to" name="to" type="date" defaultValue={to ?? ''} />
        </div>

        <div className="field">
          <label htmlFor="f-show">Superseded</label>
          <select id="f-show" name="show" defaultValue={showSuperseded ? 'all' : 'current'}>
            <option value="current">Current only</option>
            <option value="all">Include superseded</option>
          </select>
        </div>

        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-primary" style={{ height: 34 }}>
            Filter
          </button>
          {filtered && (
            <Link
              href="/app/certificates"
              className="btn btn-secondary"
              style={{ height: 34, display: 'inline-flex', alignItems: 'center' }}
            >
              Clear
            </Link>
          )}
        </div>
      </form>

      <p className="muted" style={{ marginTop: 0, marginBottom: 12, fontSize: 12 }}>
        {rows.length} {rows.length === 1 ? 'certificate' : 'certificates'}
        {rows.length >= 300 ? ' (capped at 300 — narrow the filters)' : ''}
        {showSuperseded ? ' including superseded records' : ' · current only'}
      </p>

      {rows.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>No certificates match.</p>
          <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
            A certificate exists as soon as an examination is approved on the{' '}
            <Link href="/app/inspections" style={{ textDecoration: 'underline' }}>
              awaiting approval
            </Link>{' '}
            screen.
          </p>
        </div>
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="data">
            <thead>
              <tr>
                <th>Report no.</th>
                <th>Asset</th>
                <th>Customer</th>
                <th>Examiner</th>
                <th>Result</th>
                <th>Issued</th>
                <th>State</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.document_id}>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {r.report_number ?? `EC-${r.reference}`}
                  </td>
                  <td>
                    <Link
                      href={`/app/assets/${r.asset_id}`}
                      style={{ textDecoration: 'underline', color: 'inherit' }}
                    >
                      <span className="mono" style={{ fontWeight: 600 }}>
                        {r.asset_tag}
                      </span>
                    </Link>
                    <div className="muted" style={{ fontSize: 12 }}>
                      {r.description}
                    </div>
                  </td>
                  <td>{r.customer_name}</td>
                  <td>{r.examiner_name}</td>
                  <td>
                    <span className={`pill pill-${r.result}`}>
                      {r.result.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="mono">{r.issued_on ?? '—'}</td>
                  <td>
                    {r.superseded_by ? (
                      <span
                        className="mono"
                        style={{ fontSize: 11, color: 'var(--st-oos-text, #b3261e)' }}
                        title="A later examination replaced this record"
                      >
                        superseded
                      </span>
                    ) : (
                      <span className="muted" style={{ fontSize: 11 }}>
                        current
                      </span>
                    )}
                  </td>
                  <td>
                    <span style={{ display: 'inline-flex', gap: 6 }}>
                      {/* View opens the PDF in the browser's viewer, where the
                          Print button prints the served file rather than a
                          re-render. The second link is the download. */}
                      <a
                        className="btn btn-secondary"
                        style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                        href={`/api/certificates/${r.document_id}?inline=1`}
                        target="_blank"
                        rel="noopener"
                      >
                        View
                      </a>
                      <a
                        className="btn btn-secondary"
                        style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                        href={`/api/certificates/${r.document_id}`}
                      >
                        PDF
                      </a>
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
