import { requireUserForPasswordChange } from '@/lib/auth';
import { ChangePasswordForm } from './form';

export default async function PasswordPage() {
  const user = await requireUserForPasswordChange();

  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        padding: 24,
        background: 'var(--surface)',
      }}
    >
      <div className="card" style={{ padding: 32, width: '100%', maxWidth: 460 }}>
        <div
          style={{
            fontSize: 11,
            fontWeight: 700,
            letterSpacing: '0.14em',
            color: 'var(--text-muted)',
            marginBottom: 10,
          }}
        >
          LARKIN · LOLER PORTAL
        </div>

        <h1 style={{ fontSize: 24, fontWeight: 700, margin: '0 0 6px' }}>
          {user.mustChange ? 'Set your password' : 'Change your password'}
        </h1>

        <p className="muted" style={{ marginTop: 0, marginBottom: 24 }}>
          {user.mustChange
            ? `Signed in as ${user.email}. An administrator gave you a password to get in — choose your own now.`
            : `Signed in as ${user.email}.`}
        </p>

        <ChangePasswordForm mustChange={user.mustChange} />

        <p className="muted" style={{ fontSize: 11.5, marginTop: 24, lineHeight: 1.6 }}>
          Changing your password signs out every other device. This one stays
          signed in.
        </p>
      </div>
    </main>
  );
}
