import { Shell } from '@/components/Shell';
import { requireUser, tenantOf, isStaff } from '@/lib/auth';
import { redirect } from 'next/navigation';
import { withTenant } from '@/lib/db';

type AssetRow = {
  id: string;
  asset_tag: string;
  description: string;
  status: string;
  next_due_at: string | null;
};

export default async function PortalHome() {
  const user = await requireUser();
  if (isStaff(user.role)) redirect('/app');

  const assets = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT id, asset_tag, description, status,
              to_char(next_due_at,'DD Mon YYYY') AS next_due_at
         FROM assets
        WHERE deleted_at IS NULL
        ORDER BY next_due_at NULLS LAST`
    );
    return rows as AssetRow[];
  });

  const overdue = assets.filter((a) => a.status === 'overdue').length;

  const nav = [
    { href: '/portal', label: 'Your equipment' },
    { href: '/portal/certificates', label: 'Certificates' },
  ];

  return (
    <Shell nav={nav} title="Your equipment" scope="customer">
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Your equipment
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
        {assets.length} items{overdue > 0 ? ` · ${overdue} overdue` : ''}
      </p>

      {assets.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>
            No equipment recorded against this account yet.
          </p>
        </div>
      ) : (
        <div className="card" style={{ overflow: 'hidden' }}>
          <table className="data">
            <thead>
              <tr>
                <th>Tag</th>
                <th>Description</th>
                <th>Status</th>
                <th>Next due</th>
              </tr>
            </thead>
            <tbody>
              {assets.map((a) => (
                <tr key={a.id}>
                  <td className="mono" style={{ fontWeight: 600 }}>
                    {a.asset_tag}
                  </td>
                  <td>{a.description}</td>
                  <td>
                    <span className={`pill pill-${a.status}`}>
                      {a.status.replace(/_/g, ' ')}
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
