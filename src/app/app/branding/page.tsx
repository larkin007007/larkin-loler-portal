import { Shell } from '@/components/Shell';
import { requireAdmin, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';
import { staffNav } from '@/lib/nav';
import { BrandingForm } from './form';
import { CertificateLogos } from './logos';

/**
 * The organisation's own branding — the white-label settings screen.
 *
 * An `admin` is the tenant's own administrator: this is their screen, and the
 * brand they set here is what their users and their clients see. Larkin's own
 * platform administrator sees the same screen for their own organisation.
 *
 * What is deliberately NOT on it: the three themes. paper/workshop/hivis are
 * per-USER (users.theme, /account/appearance) — a company does not decide how
 * an individual's eyes cope with sunlight. And no status colour, at all.
 */
export default async function BrandingPage() {
  const user = await requireAdmin();

  const row = await withTenant(tenantOf(user), async (c) => {
    const { rows } = await c.query(
      `SELECT name,
              coalesce(brand_json ->> 'brand', '#e3000f')     AS brand,
              coalesce(brand_json ->> 'brand_ink', '#ffffff') AS brand_ink,
              coalesce(brand_json ->> 'logo_url', '')         AS logo_url,
              coalesce(brand_json ->> 'wordmark', name)       AS wordmark,
              coalesce(certificate_header_json ->> 'line1', name) AS cert_line1,
              coalesce(certificate_header_json ->> 'report_prefix', '') AS report_prefix,
              coalesce(certificate_header_json ->> 'report_start', '')  AS report_start,
              coalesce(certificate_footer_json ->> 'address', '')    AS cert_footer,
              certificate_logo_key IS NOT NULL AS has_certificate_logo,
              leea_logo_key        IS NOT NULL AS has_leea_logo
         FROM organisations
        WHERE id = $1`,
      [user.organisationId]
    );
    return rows[0] as
      | {
          name: string;
          brand: string;
          brand_ink: string;
          logo_url: string;
          wordmark: string;
          cert_line1: string;
          report_prefix: string;
          report_start: string;
          cert_footer: string;
          has_certificate_logo: boolean;
          has_leea_logo: boolean;
        }
      | undefined;
  });

  if (!row) {
    return (
      <Shell nav={staffNav(user)} title="Branding" scope="admin">
        <p className="muted">This organisation could not be read.</p>
      </Shell>
    );
  }

  return (
    <Shell nav={staffNav(user)} title="Branding" scope="admin">
      <h1 style={{ fontSize: 26, fontWeight: 700, margin: '0 0 6px' }}>Branding</h1>
      <p className="muted" style={{ marginTop: 0, marginBottom: 20 }}>
        How your organisation looks to your own staff and to your clients. This
        is the white-label block: another inspection body running this software
        puts its own logo and colour here and the product stops looking like
        anyone else&rsquo;s.
      </p>

      <div className="card" style={{ padding: 20, marginBottom: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 4px' }}>
          {row.name}
        </h2>
        <p className="muted" style={{ margin: '0 0 16px', fontSize: 13 }}>
          Status colours are not brand colours. In test, due soon, overdue and
          out of service are the same on every installation, because they are
          the meaning of a pass and a fail, not decoration.
        </p>

        <BrandingForm
          brand={row.brand}
          brandInk={row.brand_ink}
          logoUrl={row.logo_url}
          wordmark={row.wordmark}
          certFooter={row.cert_footer}
          reportPrefix={row.report_prefix}
          reportStart={row.report_start}
        />
      </div>

      {/* The two logos the certificate prints. Administrator-only, like the
          rest of this screen, and audited by the organisations_audit_logos
          trigger from migration 021. */}
      <CertificateLogos
        hasCertificateLogo={row.has_certificate_logo}
        hasLeeaLogo={row.has_leea_logo}
      />

      {/* A live preview is worth more than a colour swatch: this is exactly
          what a pill and a button will look like in the tenant's brand. */}
      <div className="card" style={{ padding: 20 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 12px' }}>Preview</h2>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn btn-primary" type="button" disabled>
            Primary action
          </button>
          <button className="btn btn-secondary" type="button" disabled>
            Secondary
          </button>
          <span className="pill pill-in_test">in test</span>
          <span className="pill pill-due_soon">due soon</span>
          <span className="pill pill-overdue">overdue</span>
          <span className="pill pill-out_of_service">out of service</span>
        </div>
        <p className="muted" style={{ marginTop: 14, marginBottom: 0, fontSize: 12 }}>
          The four status pills above do not change with the brand colour — that
          is the point.
        </p>
      </div>

      <p className="muted" style={{ marginTop: 16, fontSize: 12 }}>
        Every change here is recorded in the audit trail with the administrator
        who made it, and with the names of the fields that changed.
      </p>
    </Shell>
  );
}
