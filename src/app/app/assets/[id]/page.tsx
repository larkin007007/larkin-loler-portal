import Link from 'next/link';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { Shell } from '@/components/Shell';
import { requireStaff, tenantOf, isAdmin } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { publicUrl, shortCode, qrDataUrl } from '@/lib/labels';
import { statusLabel, isDoNotUse } from '@/lib/status';
import { visibilityLabel, visibilityTitle } from '@/lib/visibility';
import { looksLikePlant } from '@/lib/plant';
import { RotateTokenButton, AddPhotoForm, EditAssetForm } from '../form';
import { LabelPrintButton } from '@/components/LabelPrint';

type Asset = {
  id: string;
  asset_tag: string;
  serial_number: string | null;
  description: string;
  category: string | null;
  equipment_class: string | null;
  swl_kg: number | null;
  manufacturer: string | null;
  year_of_manufacture: number | null;
  details: string | null;
  notes: string | null;
  /* the three plant attributes (migration 023) */
  model: string | null;
  mast_configuration: string | null;
  reach_mm: number | null;
  status: string;
  public_token: string;
  last_examined_at: string | null;
  next_due_at: string | null;
  customer_name: string;
  customer_address: string | null;
  site_id: string | null;
  site_name: string | null;
  site_address: string | null;
};

type Inspection = {
  id: string;
  examination_type: string;
  examined_at: string;
  next_due_at: string | null;
  result: string;
  examiner_name: string | null;
  certificate_state: string | null;
};

/** The origin the request arrived on, so the QR works on preview and live alike. */
async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get('x-forwarded-host') ?? h.get('host') ?? 'localhost:3100';
  const proto = h.get('x-forwarded-proto') ?? (host.startsWith('localhost') ? 'http' : 'https');
  return `${proto}://${host}`;
}

export default async function AssetPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const user = await requireStaff();
  const admin = isAdmin(user.role);

  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();

  const data = await withTenant(tenantOf(user), async (c) => {
    const a = await c.query(
      `SELECT a.id, a.asset_tag, a.serial_number, a.description, a.category,
              a.equipment_class, a.swl_kg, a.status, a.public_token,
              a.manufacturer, a.year_of_manufacture, a.details, a.notes,
              a.model, a.mast_configuration, a.reach_mm,
              a.site_id,
              to_char(a.last_examined_at,'DD Mon YYYY') AS last_examined_at,
              to_char(a.next_due_at,'DD Mon YYYY')       AS next_due_at,
              cu.name AS customer_name, cu.address AS customer_address,
              s.name AS site_name, s.address AS site_address
         FROM assets a
         JOIN customers cu ON cu.id = a.customer_id
         LEFT JOIN sites s ON s.id = a.site_id
        WHERE a.id = $1 AND a.deleted_at IS NULL`,
      [id]
    );
    if (a.rows.length === 0) return null;

    const i = await c.query(
      `SELECT i.id, i.examination_type,
              to_char(i.examined_at,'DD Mon YYYY') AS examined_at,
              to_char(i.next_due_at,'DD Mon YYYY') AS next_due_at,
              i.result, u.name AS examiner_name,
              /* The certificate document itself, not a boolean: this column is
                 a link to the PDF now (view / download), so it needs the id.
                 Scalar subquery and LIMIT 1 — one examination has one
                 certificate, and a plain join would fan the row out if that
                 ever stopped being true. */
              (SELECT d.id FROM documents d
                WHERE d.owner_inspection_id = i.id
                  AND d.document_type = 'certificate'
                  AND d.deleted_at IS NULL
                LIMIT 1) AS certificate_document_id
         FROM inspections i
         LEFT JOIN users u ON u.id = i.examiner_id
        WHERE i.asset_id = $1
        ORDER BY i.examined_at DESC
        LIMIT 25`,
      [id]
    );

    const d = await c.query(
      `SELECT d.id, d.document_type, d.filename, d.bytes,
              d.revision, to_char(d.review_due_at,'DD Mon YYYY') AS review_due_at,
              d.visibility, to_char(d.ingested_at,'DD Mon YYYY') AS ingested_at
         FROM documents d
        WHERE d.owner_asset_id = $1 AND d.deleted_at IS NULL
        ORDER BY d.ingested_at DESC
        LIMIT 50`,
      [id]
    );

    // The dropdown in the edit form. Sites belong to a customer, not to the
    // asset, so this asks for the sites of the customer this asset belongs to
    // — the asset's own customer_id, read from the row, never from a form.
    const st = await c.query(
      `SELECT s.id, s.name
         FROM sites s
        WHERE s.customer_id = (SELECT customer_id FROM assets WHERE id = $1)
        ORDER BY s.name`,
      [id]
    );

    // Whether there is a photograph to draw. The picture itself comes from
    // /api/assets/{id}/photo — one thumbnail, cached, rather than object keys
    // carried around in the page payload.
    const p = await c.query(
      `SELECT EXISTS (
                SELECT 1 FROM documents d
                 WHERE d.owner_asset_id = $1
                   AND d.document_type = 'photo'
                   AND d.deleted_at IS NULL
              ) AS has_photo`,
      [id]
    );

    return {
      asset: a.rows[0] as Asset,
      sites: st.rows as { id: string; name: string }[],
      inspections: i.rows as (Inspection & { certificate_document_id: string | null })[],
      hasPhoto: (p.rows[0] as { has_photo: boolean } | undefined)?.has_photo ?? false,
      docs: d.rows as {
        id: string;
        document_type: string;
        filename: string;
        bytes: number;
        revision: string | null;
        review_due_at: string | null;
        visibility: string;
        ingested_at: string;
      }[],
    };
  });

  if (!data) notFound();
  const { asset, sites, inspections, docs, hasPhoto } = data;

  const base = await origin();
  const link = publicUrl(base, asset.public_token);
  const qr = await qrDataUrl(link);

  return (
    <Shell nav={staffNav(user)} title={asset.asset_tag} scope={admin ? 'admin' : 'examiner'}>
      <p style={{ margin: '0 0 4px' }}>
        <Link href="/app" className="muted" style={{ fontSize: 12 }}>
          ← Asset register
        </Link>
      </p>

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 16,
          flexWrap: 'wrap',
          marginBottom: 20,
        }}
      >
        <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', minWidth: 0 }}>
          {/* The identification photograph — the same thumbnail the register
              and the label sheet draw, so the picture in the list, the picture
              here and the picture on the printed label are one picture. */}
          {hasPhoto ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={`/api/assets/${asset.id}/photo`}
              alt={`Photograph of ${asset.asset_tag}`}
              width={88}
              height={88}
              style={{
                flex: '0 0 88px',
                width: 88,
                height: 88,
                objectFit: 'cover',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: 'var(--surface-2)',
              }}
            />
          ) : (
            <div
              aria-hidden="true"
              style={{
                flex: '0 0 88px',
                width: 88,
                height: 88,
                borderRadius: 8,
                border: '1px dashed var(--border)',
                display: 'grid',
                placeItems: 'center',
                fontSize: 10,
                lineHeight: 1.25,
                textAlign: 'center',
                color: 'var(--text-muted)',
              }}
            >
              no
              <br />
              photograph
            </div>
          )}
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>
              {asset.asset_tag}
            </h1>
            <p className="muted" style={{ margin: 0 }}>
              {asset.description} · {asset.customer_name}
              {asset.site_name ? ` · ${asset.site_name}` : ''}
            </p>
            {/* The photograph control sits under the title, beside the picture
                it governs — not in a settings page. Same picker as the
                add-asset form: camera or library, resized in the browser, with
                a 200px thumbnail derived from the same bitmap. */}
            <div style={{ marginTop: 10 }}>
              <AddPhotoForm assetId={asset.id} hasPhoto={hasPhoto} />
            </div>
          </div>
        </div>
        <span className={`pill pill-${asset.status}`} style={{ fontSize: 13 }}>
          {statusLabel(asset.status)}
        </span>
      </div>

      {/* An asset nobody has examined, or one taken out of service, says so in
          the largest thing on the page. Spec Ch.8's liability rule is written
          for the public page, but the instruction is the same here: the person
          about to use the kit must not have to read a small pill to find out. */}
      {isDoNotUse(asset.status) && (
        <div
          className="banner"
          role="alert"
          style={{
            marginBottom: 16,
            fontSize: 15,
            fontWeight: 700,
            background: 'var(--st-oos-bg)',
            borderColor: 'var(--st-oos-border)',
            color: 'var(--st-oos-text)',
          }}
        >
          {asset.status === 'never_tested'
            ? 'DO NOT USE — this equipment has never been examined. No thorough examination is on record.'
            : 'DO NOT USE — this equipment is out of service.'}
        </div>
      )}

      {/* Examine it now. An examiner who has just added a piece of equipment
          should not have to go hunting for the capture screen — Ch.7's whole
          argument is that the person is standing in front of the machine. */}
      {asset.status === 'never_tested' && (
        <p style={{ margin: '0 0 20px' }}>
          <Link
            href={`/app/examine?asset=${asset.id}`}
            className="btn btn-primary"
          >
            Examine this equipment now
          </Link>
        </p>
      )}

      {/* THE QUICK PRINT. Asked for 18 Dec 2026: "quick print function for each
          ... on the add asset page and inspecting asset page as well so when
          adding/inspecting assets can be printed quickly."

          It sits here, above the fold and above everything else on the page,
          because the moment an examiner is standing at a machine with a label
          gun in the other hand is the moment it is needed. Printing a 50 × 30 mm
          label should not be four screens away on a sheet of 200. */}
      <div
        className="card"
        style={{
          padding: '12px 16px',
          marginBottom: 20,
          display: 'flex',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <span className="eyebrow" style={{ margin: 0 }}>
          Label
        </span>
        <span className="muted" style={{ fontSize: 12 }}>
          50 &times; 30 mm, landscape
        </span>
        <span style={{ flex: '1 1 auto' }} />
        <LabelPrintButton assetId={asset.id} assetTag={asset.asset_tag} />
      </div>

      {/* --- identity ------------------------------------------------------
          THE FIELD LIST IS LARKIN'S OWN, 21 Dec 2026:

            "Customer, Customer Full Address, Manufacturer, Asset tag,
             Description, Site, Serial number, Category, Equipment class,
             SWL (kg), YOM, details, Notes, Last examined, Next due"

          In that order, because that is the order on the paper record the
          person reading it is working down. Every one of the fifteen is here;
          the headings are grouped because Customer and Customer Full Address
          belong together and the two dates belong together, but nothing has
          been dropped and nothing has been reordered. */}
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
            margin: '0 0 14px',
          }}
        >
          <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0 }}>Identity</h2>
          {/* Administrator only, because UPDATE on assets is administrator-only
              at the row level too. An examiner who wants a detail changed still
              has the supervisor to ask; they cannot quietly rewrite the register
              from the field. */}
          {admin && (
            <EditAssetForm
              asset={{
                id: asset.id,
                asset_tag: asset.asset_tag,
                description: asset.description,
                serial_number: asset.serial_number,
                manufacturer: asset.manufacturer,
                category: asset.category,
                equipment_class: asset.equipment_class,
                swl_kg: asset.swl_kg,
                year_of_manufacture: asset.year_of_manufacture,
                details: asset.details,
                notes: asset.notes,
                site_id: asset.site_id,
                model: asset.model,
                mast_configuration: asset.mast_configuration,
                reach_mm: asset.reach_mm,
              }}
              sites={sites}
            />
          )}
        </div>
        <dl
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))',
            gap: 14,
            margin: 0,
          }}
        >
          {(
            [
              ['Customer', asset.customer_name],
              ['Customer full address', asset.customer_address || '—', true],
              ['Manufacturer', asset.manufacturer || '—'],
              ['Asset tag', asset.asset_tag],
              ['Description', asset.description],
              ['Site', asset.site_name || '—'],
              ['Site address', asset.site_address || '—', true],
              ['Serial number', asset.serial_number || '—'],
              ['Category', asset.category || '—'],
              ['Equipment class', asset.equipment_class || '—'],
              ['SWL (kg)', asset.swl_kg ? `${asset.swl_kg}` : '—'],
              ['YOM', asset.year_of_manufacture ? String(asset.year_of_manufacture) : '—'],
              // The three plant attributes (migration 023) — only shown when
              // the machine is plant, and only listed when one has been set.
              ...(looksLikePlant(asset.equipment_class, asset.category)
                ? ([
                    ['Model', asset.model || '—'],
                    ['Mast configuration', asset.mast_configuration || '—'],
                    ['Reach (mm)', asset.reach_mm ? String(asset.reach_mm) : '—'],
                  ] as [string, string][])
                : []),
              ['Details', asset.details || '—', true],
              ['Notes', asset.notes || '—', true],
              ['Last examined', asset.last_examined_at ?? 'never'],
              ['Next due', asset.next_due_at ?? '—'],
            ] as [string, string, boolean?][]
          ).map(([k, v, wide]) => (
            <div key={k} style={wide ? { gridColumn: '1 / -1' } : undefined}>
              <dt className="muted" style={{ fontSize: 11, marginBottom: 3 }}>
                {k}
              </dt>
              {/* pre-wrap so a three-line address or a long "details" block
                  keeps the shape it was typed in rather than collapsing to one
                  run-on line. */}
              <dd
                style={{
                  margin: 0,
                  fontWeight: 600,
                  whiteSpace: wide ? 'pre-wrap' : undefined,
                }}
              >
                {v}
              </dd>
            </div>
          ))}
        </dl>
      </div>

      {/* --- public link / label ------------------------------------------- */}
      <div className="card" style={{ padding: 20, marginBottom: 16 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 6px' }}>
          Public link and label
        </h2>
        <p className="muted" style={{ margin: '0 0 16px', fontSize: 12 }}>
          Staff-only view. This is what the QR code encodes and what goes on an
          NFC tag. The public page shows status, description, asset tag, safe
          working load, last examined, next due and owner — nothing else.
        </p>

        <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap', alignItems: 'flex-start' }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={qr}
            alt={`QR code for ${asset.asset_tag}`}
            width={150}
            height={150}
            style={{ border: '1px solid var(--border)', borderRadius: 6, background: '#fff' }}
          />
          <div style={{ minWidth: 260, flex: 1 }}>
            <div className="muted" style={{ fontSize: 11, marginBottom: 3 }}>
              Short code (type this if the sticker is damaged)
            </div>
            <div
              className="mono"
              style={{ fontSize: 24, fontWeight: 700, letterSpacing: '0.08em', marginBottom: 14 }}
            >
              {shortCode(asset.public_token)}
            </div>

            <div className="muted" style={{ fontSize: 11, marginBottom: 3 }}>
              Public URL (this is what the tag is programmed with)
            </div>
            <code
              className="mono"
              style={{ fontSize: 12, wordBreak: 'break-all', display: 'block', marginBottom: 14 }}
            >
              {link}
            </code>

            <div className="muted" style={{ fontSize: 11, marginBottom: 3 }}>
              Full token
            </div>
            <code className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}>
              {asset.public_token}
            </code>

            {admin && (
              <>
                <div style={{ marginTop: 16, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <Link
                    href={`/app/labels?ids=${asset.id}`}
                    className="btn btn-secondary"
                    style={{ height: 30, fontSize: 12, display: 'inline-flex', alignItems: 'center' }}
                  >
                    Show label here
                  </Link>
                  <RotateTokenButton id={asset.id} />
                </div>
                <p className="muted" style={{ marginTop: 8, fontSize: 11 }}>
                  Issuing a new link immediately retires this one — any label
                  already printed will stop resolving.
                </p>
              </>
            )}
          </div>
        </div>
      </div>

      {/* --- documents ------------------------------------------------------ */}
      <div className="card" style={{ overflow: 'hidden', marginBottom: 16 }}>
        <h2
          style={{
            fontSize: 16,
            fontWeight: 700,
            margin: 0,
            padding: '18px 20px 12px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
          }}
        >
          Documents
          {admin && (
            <Link
              href="/app/documents"
              className="btn btn-secondary"
              style={{ height: 28, fontSize: 12, padding: '0 10px' }}
            >
              Upload
            </Link>
          )}
        </h2>
        {docs.length === 0 ? (
          <p className="muted" style={{ padding: '0 20px 20px', margin: 0 }}>
            No manuals, safety data sheets or photographs held against this
            asset.
          </p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Type</th>
                <th>File</th>
                <th>Revision</th>
                <th>Review due</th>
                <th>Seen by</th>
                <th>Added</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td className="muted" style={{ fontSize: 11 }}>
                    {d.document_type}
                  </td>
                  <td style={{ fontWeight: 600 }}>{d.filename}</td>
                  <td className="mono">{d.revision ?? '—'}</td>
                  <td className="mono">{d.review_due_at ?? '—'}</td>
                  <td
                    className="muted"
                    style={{ fontSize: 11 }}
                    title={visibilityTitle(d.visibility)}
                  >
                    {visibilityLabel(d.visibility)}
                  </td>
                  <td className="mono muted">{d.ingested_at}</td>
                  <td>
                    <a
                      className="btn btn-secondary"
                      style={{ height: 28, fontSize: 12, padding: '0 10px' }}
                      href={
                        d.document_type === 'certificate'
                          ? `/api/certificates/${d.id}`
                          : `/api/documents/${d.id}`
                      }
                    >
                      Download
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {/* --- examination history -------------------------------------------- */}
      <div className="card" style={{ overflow: 'hidden' }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: 0, padding: '18px 20px 12px' }}>
          Examination history
        </h2>
        {inspections.length === 0 ? (
          <p className="muted" style={{ padding: '0 20px 20px', margin: 0 }}>
            No examinations recorded against this asset yet.
          </p>
        ) : (
          <table className="data">
            <thead>
              <tr>
                <th>Examined</th>
                <th>Type</th>
                <th>Examiner</th>
                <th>Result</th>
                <th>Next due</th>
                <th>Certificate</th>
              </tr>
            </thead>
            <tbody>
              {inspections.map((i) => (
                <tr key={i.id}>
                  <td className="mono">{i.examined_at}</td>
                  <td>{i.examination_type}</td>
                  <td>{i.examiner_name ?? '—'}</td>
                  <td>
                    <span className={`pill pill-${i.result}`}>
                      {i.result.replace(/_/g, ' ')}
                    </span>
                  </td>
                  <td className="mono">{i.next_due_at ?? '—'}</td>
                  <td>
                    {/* View / print / download, on the asset itself. "View"
                        opens the same PDF in the browser's viewer, where the
                        Print button prints the file the portal served — not a
                        re-render, so what the office prints is the record.
                        The signed-in badge is the download. */}
                    {i.certificate_document_id ? (
                      <span style={{ display: 'inline-flex', gap: 10 }}>
                        <a
                          className="link"
                          href={`/api/certificates/${i.certificate_document_id}?inline=1`}
                          target="_blank"
                          rel="noopener"
                        >
                          View
                        </a>
                        <a
                          className="link"
                          href={`/api/certificates/${i.certificate_document_id}`}
                        >
                          Download
                        </a>
                      </span>
                    ) : (
                      <span className="mono muted">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </Shell>
  );
}
