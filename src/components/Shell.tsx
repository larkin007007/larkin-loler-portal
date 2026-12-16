import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { getBrand } from '@/lib/brand';
import { logoutAction } from '@/app/actions';
import { UserMenu } from './UserMenu';

type NavItem = { href: string; label: string };

/**
 * The shared chrome for /app and /portal.
 * Spec Ch.2: "Three distinct shells, one design system." This is the frame;
 * each shell passes its own nav, derived from the role the database returned.
 *
 * CHANGED 17 Dec 2026, at Larkin's request:
 *
 *   * the logo is bigger and no longer forced into a circle. It was a 34px
 *     round crop, which chopped the edges off a wordmark. Now it is a 56px
 *     box with `object-fit: contain`, so a wide logo stays wide and a square
 *     one stays square — the shape is the tenant's, not ours;
 *   * the user's name, role, display settings, password and sign-out have
 *     moved from the bottom of the side rail to the TOP RIGHT of the topbar,
 *     behind the user's own name. Spec Ch.5 puts account actions where people
 *     look for them, and on a phone the foot of a 100vh rail was below the
 *     fold — the settings link was unreachable without scrolling the rail.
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

  const wordmark = brand.wordmark ?? brand.organisationName ?? 'LOLER';
  const initial = wordmark.trim().charAt(0).toUpperCase();

  return (
    <div className="app-shell">
      <aside className="side-rail">
        <div className="rail-brand">
          {/* The organisation's own logo, from organisations.brand_json.
              White-label is the point: a second tenant sees its own mark here,
              not Larkin's. `contain`, not `cover`: a circular crop of a wide
              wordmark loses the ends of the words. */}
          {brand.logoUrl ? (
            <span className="rail-logo">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={brand.logoUrl}
                alt={wordmark}
                title={wordmark}
              />
            </span>
          ) : (
            <span className="rail-logo rail-logo-initial" aria-hidden="true">
              {initial}
            </span>
          )}
          <div className="rail-wordmark" title={wordmark}>
            <div className="rail-wordmark-name">{wordmark}</div>
            <div className="rail-wordmark-sub">LOLER Portal</div>
          </div>
        </div>

        <nav aria-label="Sections">
          {nav.map((n) => (
            <Link key={n.href} href={n.href} className="nav">
              {n.label}
            </Link>
          ))}
        </nav>
      </aside>

      <div className="main">
        <header className="topbar">
          <span style={{ fontSize: 13, fontWeight: 600, minWidth: 0 }}>{title}</span>
          <span className="scope-chip">{scope.toUpperCase()}</span>
          {/* push the account block to the far right */}
          <span style={{ flex: 1 }} />
          <UserMenu
            name={user.name}
            email={user.email}
            role={user.role}
          />
        </header>
        <main className="content">{children}</main>
      </div>
    </div>
  );
}
