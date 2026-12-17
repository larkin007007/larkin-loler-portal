import { Shell } from '@/components/Shell';
import { requireAdmin, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { CreateUserForm, RoleForm, StatusButton, PasswordResetForm, SignatoryToggle, RemoveButton, ActAsButton } from './forms';

type Row = {
  id: string;
  name: string;
  email: string;
  role: string;
  status: string;
  customer_id: string | null;
  customer_name: string | null;
  last_login_at: string | null;
  can_sign_certificates: boolean;
};

export default async function UsersPage() {
  const user = await requireAdmin();

  const { users, customers } = await withTenant(tenantOf(user), async (c) => {
    const u = await c.query(
      `SELECT u.id, u.name, u.email, u.role, u.status, u.customer_id,
              u.can_sign_certificates,
              cu.name AS customer_name,
              to_char(u.last_login_at,'DD Mon YYYY HH24:MI') AS last_login_at
         FROM users u
         LEFT JOIN customers cu ON cu.id = u.customer_id
        WHERE u.status <> 'removed'
        ORDER BY u.role, u.name`
    );
    const cu = await c.query(
      `SELECT id, name FROM customers ORDER BY name`
    );
    return {
      users: u.rows as Row[],
      customers: cu.rows as { id: string; name: string }[],
    };
  });

  const isPlatformAdmin = user.role === 'platform_admin';

  return (
    <Shell nav={staffNav(user)} title="Users" scope="admin">
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>Users</h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
        {users.length} {users.length === 1 ? 'user' : 'users'} in this
        organisation. An email address can only belong to one account across
        all organisations.
      </p>

      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 12px' }}>
          Add a user
        </h2>
        <CreateUserForm customers={customers} isPlatformAdmin={isPlatformAdmin} />
      </div>

      <div className="card" style={{ overflow: 'hidden' }}>
        <table className="data">
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th>Customer</th>
              <th>Status</th>
              <th>Last sign-in</th>
              <th>Signatory</th>
              <th>Password</th>
              <th></th>
              <th></th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td style={{ fontWeight: 600 }}>{u.name}</td>
                <td className="mono">{u.email}</td>
                <td>
                  <RoleForm
                    id={u.id}
                    role={u.role}
                    options={
                      u.customer_id
                        ? [
                            { value: 'customer_viewer', label: 'Customer viewer' },
                            { value: 'customer_admin', label: 'Customer admin' },
                          ]
                        : [
                            { value: 'examiner', label: 'Examiner' },
                            { value: 'admin', label: 'Administrator' },
                            ...(isPlatformAdmin
                              ? [{ value: 'platform_admin', label: 'Platform admin' }]
                              : []),
                          ]
                    }
                  />
                </td>
                <td className="muted">{u.customer_name ?? '—'}</td>
                <td>
                  <span
                    className={`pill ${u.status === 'active' ? 'pill-in_test' : 'pill-out_of_service'}`}
                  >
                    {u.status}
                  </span>
                </td>
                <td className="mono muted">{u.last_login_at ?? 'never'}</td>
                <td>
                  {u.customer_id ? (
                    <span className="muted">—</span>
                  ) : (
                    <SignatoryToggle
                      id={u.id}
                      canSign={u.can_sign_certificates}
                      isSelf={u.id === user.userId}
                    />
                  )}
                </td>
                <td>
                  <PasswordResetForm id={u.id} />
                </td>
                <td>
                  <StatusButton id={u.id} status={u.status} />
                </td>
                <td>
                  {u.id === user.userId ? (
                    <span className="muted">—</span>
                  ) : (
                    <ActAsButton id={u.id} name={u.name} />
                  )}
                </td>
                <td>
                  {u.id === user.userId ? (
                    <span className="muted">—</span>
                  ) : (
                    <RemoveButton id={u.id} name={u.name} email={u.email} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>
        Suspending an account signs that user out immediately and keeps the
        account and its audit trail. Only a platform administrator can create or
        promote another platform administrator.
      </p>
      <p className="muted" style={{ marginTop: 8, fontSize: 12 }}>
        A <strong>signatory</strong> is the member of staff whose name prints in
        the &ldquo;Approved by&rdquo; field of a certificate — a designation an
        administrator sets here, and one that only another administrator can
        grant. It confers no other permission, and a customer user can never hold
        it. The examiner whose name also appears on the certificate is the person
        who carried out the examination, taken from the examination record.
      </p>
    </Shell>
  );
}
