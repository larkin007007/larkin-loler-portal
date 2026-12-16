import Link from 'next/link';
import { headers } from 'next/headers';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { publicUrl, shortCode, qrDataUrl } from '@/lib/labels';

/**
 * The label sheet.
 *
 * Spec Ch.11: "A4 sheets of 12, 24 and 48 for laser printing; single labels for
 * industrial printers. Design one tile that composes cleanly at all sizes."
 *
 * The user's instruction: the link is attached to every asset as it is created,
 * and the label data is pulled "as and when required" to programme NFC or make
 * a QR code. So this screen is a read over the register, not a stored document.
 *
 * Staff-only, as the user asked. A customer user never sees a token — the
 * public page is the only thing they get, and that is by token alone.
 */

type Row = {
  id: string;
  asset_tag: string;
  description: string;
  public_token: string;
  customer_name: string;
  /** true when the asset has a photograph to draw beside the QR code */
  has_photo: boolean;
};

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3100';
  const proto =
    h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export default async function LabelsPage({
  searchParams,
}: {
  searchParams: Promise<{ ids?: string }>;
}) {
  const user = await requireStaff();
  const admin = isAdmin(user.role);
  const { ids } = await searchParams;

  // A comma-separated id list restricts the sheet to a chosen few (the "print
  // label" button on an asset). With no list, the sheet covers the whole
  // register, because that is the common case when a batch of tags is being
  // programmed.
  const picked = (ids ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => /^[0-9a-f-]{36}$/i.test(s));

  const rows = await withTenant(tenantOf(user), async (c) => {
    // `has_photo` is a boolean, not a key: the sheet only needs to know whether
    // to draw an <img>, and the picture itself comes from /api/assets/{id}/photo
    // so it is fetched once and cached by the browser. A label sheet of 200
    // assets would otherwise carry 200 object reads in one page load.
    const select = `SELECT a.id, a.asset_tag, a.description, a.public_token,
                  cu.name AS customer_name,
                  EXISTS (SELECT 1 FROM documents d
                           WHERE d.owner_asset_id = a.id
                             AND d.document_type = 'photo'
                             AND d.deleted_at IS NULL) AS has_photo`;
    const q =
      picked.length > 0
        ? `${select}
             FROM assets a JOIN customers cu ON cu.id = a.customer_id
            WHERE a.id = ANY($1::uuid[]) AND a.deleted_at IS NULL
            ORDER BY a.asset_tag`
        : `${select}
             FROM assets a JOIN customers cu ON cu.id = a.customer_id
            WHERE a.deleted_at IS NULL
            ORDER BY a.asset_tag
            LIMIT 200`;
    const { rows } = await c.query(q, picked.length > 0 ? [picked] : []);
    return rows as Row[];
  });

  const base = await origin();
  const withQr = await Promise.all(
    rows.map(async (r) => ({
      ...r,
      qr: await qrDataUrl(publicUrl(base, r.public_token)),
      url: publicUrl(base, r.public_token),
    }))
  );

  return (
    <Shell nav={staffNav(user)} title="Labels" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>Labels</h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 6 }}>
        Every asset already carries its public link. Print a QR here, or read
        the URL and short code to programme an NFC tag. Staff only — no customer
        user can see a token.
      </p>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20, fontSize: 12 }}>
        {picked.length > 0
          ? `Showing the ${withQr.length} selected ${withQr.length === 1 ? 'asset' : 'assets'}. `
          : `Showing ${withQr.length} assets (capped at 200). `}
        <Link href="/app/labels" style={{ textDecoration: 'underline' }}>
          Show the whole register
        </Link>
      </p>

      {withQr.length === 0 ? (
        <div className="card" style={{ padding: 40, textAlign: 'center' }}>
          <p style={{ margin: 0, fontWeight: 600 }}>No assets to label.</p>
          <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
            <Link href="/app/assets/new" style={{ textDecoration: 'underline' }}>
              Add an asset
            </Link>{' '}
            and its link is created with it.
          </p>
        </div>
      ) : (
        <div
          className="label-sheet"
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))',
            gap: 12,
          }}
        >
          {withQr.map((r) => (
            <div
              key={r.id}
              className="card label-tile"
              style={{
                padding: 14,
                display: 'flex',
                gap: 12,
                alignItems: 'center',
                breakInside: 'avoid',
              }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={r.qr}
                alt={`QR code for ${r.asset_tag}`}
                width={84}
                height={84}
                style={{ flex: '0 0 84px', background: '#fff', borderRadius: 4 }}
              />
              {/* The identification photograph. A label that carries a picture
                  of the machine is the fastest way for whoever is holding the
                  sticker to be sure it belongs on that machine — Ch.8 rank 2's
                  argument, applied to the paper. No photograph is normal, so a
                  placeholder is drawn rather than nothing: the tile keeps its
                  shape whether or not there is a picture to put in it. */}
              {r.has_photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/assets/${r.id}/photo`}
                  alt={`Photograph of ${r.asset_tag}`}
                  width={64}
                  height={64}
                  style={{
                    flex: '0 0 64px',
                    objectFit: 'cover',
                    borderRadius: 4,
                    border: '1px solid var(--border)',
                    background: 'var(--surface-2)',
                  }}
                />
              ) : (
                <div
                  aria-hidden="true"
                  title="No photograph recorded"
                  style={{
                    flex: '0 0 64px',
                    width: 64,
                    height: 64,
                    borderRadius: 4,
                    border: '1px dashed var(--border)',
                    display: 'grid',
                    placeItems: 'center',
                    fontSize: 9,
                    lineHeight: 1.2,
                    textAlign: 'center',
                    color: 'var(--text-muted)',
                  }}
                >
                  no
                  <br />
                  photo
                </div>
              )}
              <div style={{ minWidth: 0 }}>
                <div
                  className="mono"
                  style={{ fontWeight: 700, fontSize: 15, lineHeight: 1.2 }}
                >
                  {r.asset_tag}
                </div>
                <div
                  className="muted"
                  style={{
                    fontSize: 11,
                    lineHeight: 1.3,
                    marginBottom: 6,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={r.description}
                >
                  {r.description}
                </div>
                <div
                  className="mono"
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    letterSpacing: '0.06em',
                  }}
                >
                  {shortCode(r.public_token)}
                </div>
                <div
                  className="mono muted"
                  style={{ fontSize: 9, wordBreak: 'break-all', lineHeight: 1.25 }}
                >
                  {r.url}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="muted" style={{ marginTop: 20, fontSize: 11 }}>
        Print this page on A4. The QR is generated at error-correction level M
        so a scuffed label still scans; keep it at least 20&nbsp;mm square.
      </p>
    </Shell>
  );
}
