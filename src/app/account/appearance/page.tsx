import Link from 'next/link';
import { requireUser, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { AppearanceForm } from './form';

/**
 * Personal display settings — theme and row density.
 *
 * This is the per-USER half of "theming". An organisation's brand colour is a
 * company decision (/app/branding); how one person's eyes cope with a phone in
 * sunlight is not. An examiner is put in hivis by default (migration 013)
 * because that is where the work is, and may change it here.
 *
 * Reachable from the account menu for every role, including customer users —
 * a customer user gets the same three palettes and the same density choice.
 */
export default async function AppearancePage() {
  const user = await requireUser();

  const row = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT theme, density FROM users WHERE id = $1`,
      [user.userId]
    );
    return rows[0] as { theme: string; density: string } | undefined;
  });

  const theme = row?.theme ?? 'paper';
  const density = row?.density ?? 'comfortable';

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
      <div className="card" style={{ padding: 32, width: '100%', maxWidth: 560 }}>
        <h1 style={{ fontSize: 24, fontWeight: 700, margin: '0 0 6px' }}>
          Display settings
        </h1>

        <p className="muted" style={{ marginTop: 0, marginBottom: 24 }}>
          {user.role === 'examiner'
            ? 'You start in hi-vis, because examination work is outdoors. Pick whichever you like here — it only changes your own screen.'
            : 'How the portal looks to you. This only changes your own screen.'}
        </p>

        <AppearanceForm theme={theme} density={density} />

        <p style={{ marginTop: 24, marginBottom: 0, fontSize: 13 }}>
          <Link href="/app" style={{ textDecoration: 'underline' }}>
            Back to the portal
          </Link>
        </p>
      </div>
    </main>
  );
}
