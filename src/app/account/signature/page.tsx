import Link from 'next/link';
import { requireUser, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { SignatureForm } from './form';

/**
 * Your signature — the mark that goes in the "Signature:" box.
 *
 * Larkin, 22 Dec 2026: "for staff add an area whereby they can either upload
 * their signature or draw it to be saved and used when approving certificates
 * in the signature area."
 *
 * This is the personal half of a certificate's appearance. The two logos are
 * the ORGANISATION's (/app/branding, administrator only); a signature is the
 * act of a named person and belongs to that person alone — which is why this
 * page is reachable by anyone signed in, and why an administrator cannot set a
 * colleague's signature even though they can set anything else.
 *
 * A customer user can reach this page too and will simply be told it is for
 * staff. That is gentler than a 403 and costs nothing: the write path is
 * refused by the database regardless of what the page shows.
 */
export default async function SignaturePage() {
  const user = await requireUser();

  const row = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT signature_key, signature_at FROM users WHERE id = $1`,
      [user.userId]
    );
    return rows[0] as
      | { signature_key: string | null; signature_at: Date | null }
      | undefined;
  });

  const isStaff =
    user.role === 'platform_admin' ||
    user.role === 'admin' ||
    user.role === 'examiner';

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
      <div className="card" style={{ padding: 32, width: '100%', maxWidth: 640 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, margin: '0 0 6px' }}>Your signature</h1>

        <p className="muted" style={{ marginTop: 0, marginBottom: 22 }}>
          {isStaff
            ? 'This is the signature printed in the “Signature:” box when you approve a certificate. Draw it or upload a picture of it — either way it only applies to you, and only you can change it.'
            : 'A signature is used when staff approve certificates. Your account does not approve certificates.'}
        </p>

        {isStaff ? (
          <SignatureForm
            hasSignature={Boolean(row?.signature_key)}
            signatureAt={
              row?.signature_at ? new Date(row.signature_at).toISOString() : null
            }
          />
        ) : (
          <div className="banner">
            Signatures are for staff accounts. Nothing to do here.
          </div>
        )}

        <p style={{ marginTop: 24, marginBottom: 0, fontSize: 13 }}>
          <Link href="/app" style={{ textDecoration: 'underline' }}>
            Back to the portal
          </Link>
        </p>
      </div>
    </main>
  );
}
