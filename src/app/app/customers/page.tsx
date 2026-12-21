import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { setPublicVisibility } from './actions';
import { CreateCustomerForm, CreateSiteForm, EditCustomerForm, EditSiteForm } from './forms';

type SiteRow = {
  id: string;
  customer_name: string;
  name: string;
  postcode: string | null;
  address: string | null;
};

type Row = {
  id: string;
  name: string;
  trading_name: string | null;
  address: string | null;
  account_ref: string | null;
  public_visibility_override: string | null;
  effective_visibility: string;
  assets: number;
  users: number;
  sites: number;
};

export default async function CustomersPage() {
  // Every staff role may open this screen and add a customer (migration 019).
  // The public-visibility control below is still administrator-only, which the
  // database trigger also refuses for anyone below admin.
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  const { rows, sites } = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT cu.id, cu.name, cu.trading_name, cu.address, cu.account_ref,
              cu.public_visibility_override,
              coalesce(cu.public_visibility_override, o.public_visibility_default)
                AS effective_visibility,
              (SELECT count(*)::int FROM assets a WHERE a.customer_id = cu.id AND a.deleted_at IS NULL) AS assets,
              (SELECT count(*)::int FROM users u WHERE u.customer_id = cu.id) AS users,
              (SELECT count(*)::int FROM sites s WHERE s.customer_id = cu.id) AS sites
         FROM customers cu
         JOIN organisations o ON o.id = cu.organisation_id
        ORDER BY cu.name`
    );
    // The sites, with their own addresses, so the "Site address" printed on a
    // certificate can be filled in for a site that was registered without one.
    const st = await c.query(
      `SELECT s.id, cu.name AS customer_name, s.name, s.postcode, s.address
         FROM sites s
         JOIN customers cu ON cu.id = s.customer_id
        WHERE s.deleted_at IS NULL
        ORDER BY cu.name, s.name`
    );
    return { rows: rows as Row[], sites: st.rows as SiteRow[] };
  });

  return (
    <Shell nav={staffNav(user)} title="Customers" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Customers
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
        Public visibility decides whether a scanned QR label shows the asset
        status page to an anonymous member of the public. It is off unless an
        administrator turns it on for that customer.
      </p>

      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 12px' }}>
          Add a customer
        </h2>
        <CreateCustomerForm />
      </div>

      {rows.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>No customers yet.</p>
          <p className="muted" style={{ marginTop: 8 }}>
            This organisation has no customers. Add one above to begin.
          </p>
        </div>
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="data">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Address</th>
                <th>Ref</th>
                <th>Sites</th>
                <th>Assets</th>
                <th>Users</th>
                <th>Public visibility</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const on = r.effective_visibility === 'opt_in';
                return (
                  <tr key={r.id}>
                    <td style={{ fontWeight: 600 }}>
                      {r.name}
                      {admin && (
                        <div style={{ marginTop: 6 }}>
                          <EditCustomerForm
                            customer={{
                              id: r.id,
                              name: r.name,
                              trading_name: r.trading_name,
                              account_ref: r.account_ref,
                              address: r.address,
                            }}
                          />
                        </div>
                      )}
                    </td>
                    {/* The address that prints as "Name and Address of Employer"
                        on the certificate. Shown here so it is obvious when it
                        is missing — a dash on this screen is a dash on the
                        statutory form. */}
                    <td
                      className="muted"
                      style={{ fontSize: 11, whiteSpace: 'pre-wrap', maxWidth: 240 }}
                    >
                      {r.address || '—'}
                    </td>
                    <td className="mono">{r.account_ref ?? '—'}</td>
                    <td className="num">{r.sites}</td>
                    <td className="num">{r.assets}</td>
                    <td className="num">{r.users}</td>
                    <td>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                        <span
                          className={`pill ${on ? 'pill-in_test' : 'pill-out_of_service'}`}
                          style={
                            on
                              ? undefined
                              : {
                                  background: 'var(--surface-sunken)',
                                  borderColor: 'var(--border)',
                                  color: 'var(--text-muted)',
                                }
                          }
                        >
                          {on ? 'Public' : 'Not public'}
                        </span>
                        {/* Turning a customer's public page on is an administrative
                            decision (sign-off: "public visibility optional but only
                            administrator can enable"). An examiner can add a
                            customer; they cannot open it to the public. */}
                        {admin ? (
                          <form action={setPublicVisibility}>
                            <input type="hidden" name="customerId" value={r.id} />
                            <input
                              type="hidden"
                              name="value"
                              value={on ? 'opt_out' : 'opt_in'}
                            />
                            <button
                              className="btn btn-secondary"
                              style={{ height: 30, fontSize: 12 }}
                            >
                              {on ? 'Disable' : 'Enable'}
                            </button>
                          </form>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {sites.length > 0 ? (
        <div className="card" style={{ padding: 20, marginTop: 20 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px' }}>Sites</h2>
          <p className="muted" style={{ margin: '0 0 14px', fontSize: 12 }}>
            A site address is what the certificate prints as the premises at
            which the examination was made.
          </p>
          <table className="data">
            <thead>
              <tr>
                <th>Customer</th>
                <th>Site</th>
                <th>Postcode</th>
                <th>Site address</th>
                {admin && <th />}
              </tr>
            </thead>
            <tbody>
              {sites.map((s) => (
                <tr key={s.id}>
                  <td className="muted" style={{ fontSize: 12 }}>
                    {s.customer_name}
                  </td>
                  <td style={{ fontWeight: 600 }}>{s.name}</td>
                  <td className="mono">{s.postcode ?? '—'}</td>
                  <td className="muted" style={{ fontSize: 11, whiteSpace: 'pre-wrap' }}>
                    {s.address || '—'}
                  </td>
                  {admin && (
                    <td>
                      <EditSiteForm
                        site={{
                          id: s.id,
                          name: s.name,
                          postcode: s.postcode,
                          address: s.address,
                        }}
                      />
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {rows.length > 0 && admin ? (
        <div className="card" style={{ padding: 20, marginTop: 20 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 12px' }}>
            Add a site
          </h2>
          <CreateSiteForm
            customers={rows.map((r) => ({ id: r.id, name: r.name }))}
          />
        </div>
      ) : null}

      <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>
        Every change here is recorded in the audit trail with the person who made
        it.
      </p>
    </Shell>
  );
}
