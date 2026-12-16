import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { statusLabel } from '@/lib/status';

type AssetRow = {
  id: string;
  asset_tag: string;
  serial_number: string | null;
  description: string;
  status: string;
  next_due_at: string | null;
  customer_name: string;
  site_name: string | null;
};

export default async function AppHome() {
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  const assets = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT a.id, a.asset_tag, a.serial_number, a.description, a.status,
              to_char(a.next_due_at,'DD Mon YYYY') AS next_due_at,
              cu.name AS customer_name, s.name AS site_name
         FROM assets a
         JOIN customers cu ON cu.id = a.customer_id
         LEFT JOIN sites s ON s.id = a.site_id
        WHERE a.deleted_at IS NULL
        ORDER BY a.next_due_at NULLS LAST
        LIMIT 200`
    );
    return rows as AssetRow[];
  });

  return (
    <Shell nav={staffNav(user)} title="Asset register" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Asset register
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 12 }}>
        {assets.length} assets in this organisation, ordered by next due date.
        This list is capped at 200 rows and is not yet searchable or virtualised
        — it will not carry a 20,000-row register.
      </p>

      {/* Every staff role may add an asset. Migration 014 widened the INSERT
          policy to include examiners: the person standing at a piece of
          equipment that is not on the register is the person best placed to
          record it. The page still calls requireStaff(), and the database
          still refuses anyone else. */}
      <p style={{ margin: '0 0 20px' }}>
        <Link href="/app/assets/new" className="btn btn-primary">
          Add asset
        </Link>
      </p>

      {assets.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            No assets recorded yet.
          </p>
          <p className="muted" style={{ marginTop: 8 }}>
            This organisation has no customers or equipment. Add a customer to
            get started.
          </p>
        </div>
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="data">
            <thead>
              <tr>
                <th>Tag</th>
                <th>Description</th>
                <th>Customer</th>
                <th>Site</th>
                <th>Status</th>
                <th>Next due</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.id}>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    <Link href={`/app/assets/${a.id}`} style={{ textDecoration: 'underline' }}>
                      {a.asset_tag}
                    </Link>
                  </td>
                  <td>{a.description}</td>
                  <td>{a.customer_name}</td>
                  <td className="muted">{a.site_name ?? '—'}</td>
                  <td>
                    <span className={`pill pill-${a.status}`}>
                      {statusLabel(a.status)}
                    </span>
                  </td>
                  <td className="mono">{a.next_due_at ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Shell>
  );
}
