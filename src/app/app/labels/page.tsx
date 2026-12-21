import Link from 'next/link';
import { Shell } from '@/components/Shell';
import { LabelPrintButton } from '@/components/LabelPrint';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { buildLabelSvg, requestOrigin, LABEL_MM } from '@/lib/labels';

/**
 * The label sheet — 50 × 30 mm landscape, one quick print per asset.
 *
 * Asked for by Larkin, 18 Dec 2026:
 *
 *   "I want each label to be on a landscape 50x30mm. This should have the QR
 *    Code, typed Weblink, Asset Tag & Description. With a quick print function
 *    for each. I am using Nelko PM220 printer so ideally want this on the add
 *    asset page and inspecting asset page as well so when adding/inspecting
 *    assets can be printed quickly."
 *
 * WHAT CHANGED AND WHY
 *
 *   This screen used to draw its own tile in HTML — a square QR <img>, a photo,
 *   the tag, the short code and a wrapped URL, in a card that grew to fit. It
 *   looked fine on screen and was useless on the printer: a card is not 50 mm
 *   wide, the browser scaled it, and the thing that came out of the PM220 was
 *   not the thing that was designed.
 *
 *   So the tile is GONE. What is on this screen now is the real label — the same
 *   SVG the printer receives, at its true 50 × 30 mm, drawn by the same function
 *   (`buildLabelSvg`) that serves /api/assets/<id>/label. What you see is what
 *   comes out. There is no second drawing to fall out of step.
 *
 * THE PREVIEW IS SCALED, THE PRINT IS NOT
 *
 *   On screen the label is scaled up to fill the card, because 50 mm on a
 *   1440 px monitor is 189 px and nobody can read a description at 189 px. The
 *   scaling is CSS only: the SVG root still says width="50mm" height="30mm", and
 *   the print window sets the page size to match. Screen: enlarged. Paper: exact.
 *
 * WHY THE PHOTO WENT
 *
 *   The label is 50 × 30 mm and Larkin listed four things for it: QR, weblink,
 *   asset tag, description. There is no fifth thing, and a photograph at 8 mm
 *   square on a thermal label is a grey smudge that costs a QR module. The
 *   photograph is still on the asset page and still in the certificate.
 *
 * Staff only, as before. A customer user never sees a token — the public page
 * is the only thing they get, and that is by token alone.
 */

type Row = {
  id: string;
  asset_tag: string;
  description: string;
  public_token: string;
  customer_name: string;
};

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
    const select = `SELECT a.id, a.asset_tag, a.description, a.public_token,
                  cu.name AS customer_name`;
    const q =
      picked.length > 0
        ? `${select}
             FROM assets a JOIN customers cu ON cu.id = a.customer_id
            WHERE a.id = ANY($1::uuid[]) AND a.deleted_at IS NULL
            ORDER BY a.asset_tag COLLATE "C"`
        : `${select}
             FROM assets a JOIN customers cu ON cu.id = a.customer_id
            WHERE a.deleted_at IS NULL
            ORDER BY a.asset_tag COLLATE "C"
            LIMIT 200`;
    const { rows } = await c.query(q, picked.length > 0 ? [picked] : []);
    return rows as Row[];
  });

  // One origin read for the whole page: 200 calls to headers() would be 200
  // dynamic lookups for a value that cannot change mid-request.
  const base = await requestOrigin();

  // The label itself, built by the same function that serves the download. The
  // QR is generated per asset (each has its own token) but the SVG wrapper, the
  // type sizing and the fitting are the printer's, not this page's.
  const labels = await Promise.all(
    rows.map(async (r) => {
      const { svg } = await buildLabelSvg(
        {
          id: r.id,
          assetTag: r.asset_tag,
          description: r.description,
          publicToken: r.public_token,
        },
        base
      );
      return { ...r, svg };
    })
  );

  return (
    <Shell nav={staffNav(user)} title="Labels" scope={admin ? 'admin' : 'examiner'}>
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>Labels</h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 6 }}>
        Each label is {LABEL_MM.width} × {LABEL_MM.height}&nbsp;mm landscape — QR code,
        the web link to type, the asset tag and the description. Press{' '}
        <strong>Print label</strong> and the print window is already set to that
        size, so there is nothing to scale.
      </p>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20, fontSize: 12 }}>
        {picked.length > 0
          ? `Showing the ${labels.length} selected ${labels.length === 1 ? 'asset' : 'assets'}. `
          : `Showing ${labels.length} assets (capped at 200). `}
        <Link href="/app/labels" style={{ textDecoration: 'underline' }}>
          Show the whole register
        </Link>
        {' · '}
        <Link href="/app/assets" style={{ textDecoration: 'underline' }}>
          Go to the register
        </Link>
      </p>

      {labels.length === 0 ? (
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
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
            gap: 16,
          }}
        >
          {labels.map((r) => (
            <div key={r.id} className="card" style={{ padding: 14 }}>
              {/* The preview. `dangerouslySetInnerHTML` because the label IS SVG
                  markup — it was generated by labelSvg() on the server, which
                  escapes every value it interpolates. */}
              <div
                className="label-preview"
                // eslint-disable-next-line react/no-danger
                dangerouslySetInnerHTML={{ __html: r.svg }}
              />

              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 10,
                  marginTop: 12,
                  flexWrap: 'wrap',
                }}
              >
                <span
                  className="muted"
                  style={{
                    fontSize: 12,
                    minWidth: 0,
                    flex: '1 1 100px',
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  }}
                  title={r.customer_name}
                >
                  {r.customer_name}
                </span>
              </div>

              <div style={{ marginTop: 8 }}>
                <LabelPrintButton assetId={r.id} assetTag={r.asset_tag} />
              </div>
            </div>
          ))}
        </div>
      )}

      <p className="muted" style={{ marginTop: 20, fontSize: 11, lineHeight: 1.6 }}>
        The QR is generated at error-correction level M so a scuffed label still
        scans, and it is 24&nbsp;mm square — above the 20&nbsp;mm floor.
        <br />
        <strong>Nelko PM220:</strong> press <strong>PNG</strong> to download the
        label at 591 × 354 px (300&nbsp;dpi) and print it from the Nelko app, or
        press <strong>Print label</strong> if the printer is already set up in
        your browser&rsquo;s print dialog.
      </p>
    </Shell>
  );
}
