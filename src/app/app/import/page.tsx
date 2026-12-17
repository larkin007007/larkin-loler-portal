import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { ImportClient } from './ImportClient';

/**
 * Import customers and assets from a spreadsheet.
 *
 * Spec Ch.9 asks for "CSV in and out" and defines the administrator by "bulk
 * work across 20,000 assets". A register you cannot load from a spreadsheet is
 * a register nobody moves to: a customer arrives with their existing equipment
 * in an Excel file, and typing 400 rows by hand is not a thing that happens.
 *
 * Two sheets, one at a time. The customer list is loaded here and passed to the
 * client so the picker has it; the file itself is read by a server action, so
 * nothing large travels in a page payload.
 */
export default async function ImportPage() {
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  const customers = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query<{
      id: string;
      name: string;
      account_ref: string | null;
    }>(`SELECT id, name, account_ref FROM customers ORDER BY name COLLATE "C"`);
    return rows;
  });

  return (
    <Shell
      nav={staffNav(user)}
      title="Import"
      scope={admin ? 'admin' : 'examiner'}
    >
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>Import</h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 6, maxWidth: '72ch' }}>
        Load customers or assets from an Excel file or a CSV. Download the
        template first — its headings are the ones this reads.
      </p>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20, maxWidth: '72ch' }}>
        An import is all or nothing. Every row is checked before a single one is
        written, and if anything is wrong you get told which row and what to fix.
      </p>

      <ImportClient customers={customers} isAdmin={admin} />

      <section style={{ marginTop: 28, maxWidth: '72ch' }}>
        <h2 style={{ fontSize: 17, fontWeight: 700, margin: '0 0 8px' }}>
          What gets recorded, and what does not
        </h2>
        <ul className="muted" style={{ marginTop: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.6 }}>
          <li>
            Every imported asset gets a public link (the QR / NFC token), so its
            label can be printed straight away.
          </li>
          <li>
            An asset with no “Next due” date is recorded as <strong>never
            tested</strong> — because nothing on record says it has been
            examined.
          </li>
          <li>
            “Last examined” and “Next due” are recorded as dates you have
            asserted from your own records. <strong>No certificate is
            created</strong>, because an import is not an examination — that
            stays an examiner signing a form.
          </li>
          <li>
            A “Location” that does not match one of that customer’s sites is
            left blank rather than invented. Sites are added on the Customers
            screen.
          </li>
        </ul>
      </section>
    </Shell>
  );
}
