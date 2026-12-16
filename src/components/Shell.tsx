import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { getBrand } from '@/lib/brand';
import { logoutAction } from '@/app/actions';

type NavItem = { href: string; label: string };

/**
 * The shared chrome for /app and /portal.
 * Spec Ch.2: "Three distinct shells, one design system." This is the frame;
 * each shell passes its own nav, derived from the role the database returned.
 */
export async function Shell({
  children,
  nav,
  title,
  scope,
}: {
  children: React.ReactNode;
  nav: NavItem[];
  title: string;
  scope: string;
}) {
  const user = await requireUser();
  const brand = await getBrand(user);

  return (
    <div className="app-shell">
      <aside className="side-rail">
        <div
          style={{
            padding: '18px 20px',
            borderBottom: '1px solid var(--border)',
            display: 'flex',
            alignItems: 'center',
            gap: 10,
          }}
        >
          {/* The organisation's own logo, from organisations.brand_json.
              White-label is the point: a second tenant sees its own mark here,
              not Larkin's. Falls back to the letter of the tenant name so a
              brand-less organisation (or a not-yet-branded seed) still reads
              as itself rather than as a blank square. */}
          {brand.logoUrl ? (
            <span
              style={{
                width: 34,
                height: 34,
                borderRadius: 999,
                background: '#fff',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
                flex: 'none',
                border: '1px solid var(--border)',
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={brand.logoUrl}
                alt={brand.wordmark ?? brand.organisationName ?? 'Organisation logo'}
                style={{ height: '100%', width: '100%', objectFit: 'cover' }}
              />
            </span>
          ) : (
            <div
              style={{
                width: 30,
                height: 30,
                borderRadius: 7,
                background: 'var(--accent)',
                color: 'var(--accent-text)',
                display: 'grid',
                placeItems: 'center',
                fontWeight: 700,
                flex: 'none',
              }}
            >
              {(brand.wordmark ?? brand.organisationName ?? 'L').trim().charAt(0).toUpperCase()}
            </div>
          )}
          <div style={{ lineHeight: 1.2, minWidth: 0 }}>
            <div
              style={{
                fontSize: 12,
                fontWeight: 700,
                letterSpacing: '0.14em',
                textTransform: 'uppercase',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
                maxWidth: 140,
              }}
              title={brand.wordmark ?? brand.organisationName ?? ''}
            >
              {brand.wordmark ?? brand.organisationName ?? 'LOLER'}
            </div>
            <div style={{ fontSize: 10.5, color: 'var(--text-muted)' }}>
              LOLER Portal
            </div>
          </div>
        </div>

        <nav style={{ padding: '8px 0', flex: 1 }}>
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="nav">
              {n.label}
            </Link>
          ))}
        </nav>

        <div
          style={{
            padding: 14,
            borderTop: '1px solid var(--border)',
            fontSize: 12,
          }}
        >
          <div style={{ fontWeight: 600 }}>{user.name}</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
            {user.role.replace(/_/g, ' ')}
          </div>
          <Link
            href="/account/appearance"
            style={{
              display: 'block',
              marginTop: 10,
              fontSize: 11,
              color: 'var(--text-muted)',
            }}
          >
            Display settings
          </Link>
          <Link
            href="/account/password"
            style={{
              display: 'block',
              marginTop: 6,
              fontSize: 11,
              color: 'var(--text-muted)',
            }}
          >
            Change password
          </Link>
          <form action={logoutAction} style={{ marginTop: 10 }}>
            <button className="btn btn-secondary btn-full" style={{ height: 32, fontSize: 12 }}>
              Sign out
            </button>
          </form>
        </div>
      </aside>

      <div className="main">
        <header className="topbar">
          <span style={{ fontSize: 13, fontWeight: 600 }}>{title}</span>
          <span
            style={{
              fontSize: 10,
              fontWeight: 700,
              letterSpacing: '0.07em',
              padding: '3px 7px',
              borderRadius: 4,
              background: 'var(--surface-sunken)',
              border: '1px solid var(--border)',
              color: 'var(--text-muted)',
            }}
          >
            {scope.toUpperCase()}
          </span>
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
