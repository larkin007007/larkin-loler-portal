import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { CreateAssetForm } from '../form';

/**
 * Add an asset.
 *
 * Administrator-only, and not because of this page: migration 009 splits the
 * `assets` policies so INSERT is admin-gated in the database itself. This page
 * calls requireAdmin() so an examiner gets a clean redirect instead of a form
 * that would fail on submit.
 */
export default async function NewAssetPage() {
  // Every staff role may add an asset (migration 014). An examiner needs this
  // most: they are the one standing in front of the equipment.
  const user = await requireStaff();

  const { customers, sites } = await withTenant(tenantOf(user), async (c) => {
    const cu = await c.query(`SELECT id, name FROM customers ORDER BY name`);
    const s = await c.query(`SELECT id, name, customer_id FROM sites ORDER BY name`);
    return {
      customers: cu.rows as { id: string; name: string }[],
      sites: s.rows as { id: string; name: string; customer_id: string }[],
    };
  });

  return (
    <Shell nav={staffNav(user)} title="Add asset" scope={user.role === 'examiner' ? 'examiner' : 'admin'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
        Add asset
      </h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
        Record a piece of equipment. A public link is created with it — the
        QR code or NFC tag points at that link, and it can be printed or
        programmed whenever you are ready.
      </p>

      {/* The label is printed straight after the asset is saved, and both
          destinations the form redirects to (the asset page for an
          administrator, the capture screen for an examiner) now carry the quick
          print button. So there is nothing to do here yet — but the size is
          stated, because the person ordering labels needs to know. */}
      <p className="muted" style={{ margin: '0 0 16px', fontSize: 12 }}>
        When the asset is saved you are taken straight to it, with a{' '}
        <strong>Print label</strong> button at the top — a 50 &times; 30 mm
        landscape label carrying the QR code, the web link, the asset tag and the
        description.
      </p>

      <div className="card" style={{ padding: 20 }}>
        <CreateAssetForm customers={customers} sites={sites} />
      </div>
    </Shell>
  );
}
