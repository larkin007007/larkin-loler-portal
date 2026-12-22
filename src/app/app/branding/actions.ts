'use server';

import { revalidatePath } from 'next/cache';
import { requireAdmin, tenantOf } from '@/lib/auth';
import { withTenant } from '@/lib/db';

export type BrandingState = { error?: string; ok?: string };

/**
 * Save the organisation's brand.
 *
 * Four fields, all of them the design's own vocabulary from lp.css:
 *
 *   --brand       one colour. The brand's single accent value.
 *   --brand-ink   the text colour that sits ON that accent (the wordmark is
 *                 white on the red pill)
 *   logo_url      one path. In production this becomes an object in the
 *                 object store; right now it is a path the app serves.
 *   wordmark      the trading name printed beside the logo
 *
 * NOT a theming surface. There is no field for a status colour and the
 * database refuses a brand_json that names one (migration 012), because a
 * tenant that could recolour "overdue" could produce a label that asserts an
 * unsafe asset is safe.
 *
 * Authorisation is three-deep and the last one is the only one that counts:
 * requireAdmin() here, the organisations_write_admin policy, and
 * guard_organisation_writes() which is per-column and re-reads who you are.
 * An admin may only touch their OWN organisation — the policy's
 * `id = current_org()` makes that structural, not a check I could forget.
 */
export async function saveBranding(
  _prev: BrandingState,
  formData: FormData
): Promise<BrandingState> {
  const brand = String(formData.get('brand') ?? '').trim();
  const brandInk = String(formData.get('brand_ink') ?? '').trim() || '#ffffff';
  const logoUrl = String(formData.get('logo_url') ?? '').trim();
  const wordmark = String(formData.get('wordmark') ?? '').trim();
  const certFooter = String(formData.get('cert_footer') ?? '').trim();
  const reportPrefixRaw = String(formData.get('report_prefix') ?? '').trim().toUpperCase();
  const reportStartRaw = String(formData.get('report_start') ?? '').trim();

  // A colour, not a style injection. The value goes into a CSS custom
  // property, so `white;}` would be a real attack if it were passed through.
  const HEX = /^#[0-9a-fA-F]{3,8}$/;
  if (!HEX.test(brand)) return { error: 'Enter the brand colour as a hex value, e.g. #e3000f.' };
  if (!HEX.test(brandInk)) return { error: 'Enter the text colour as a hex value, e.g. #ffffff.' };

  // A path the app serves, not an arbitrary URL: an off-site logo would leak a
  // request to a third party from every page load, including the public one.
  if (logoUrl && !/^\/[A-Za-z0-9._\-\/]+$/.test(logoUrl)) {
    return { error: 'The logo path must be a path on this site, e.g. /brand-logo.jpg.' };
  }
  if (wordmark.length > 80) return { error: 'Keep the wordmark under 80 characters.' };
  if (certFooter.length > 200) {
    return { error: 'Keep the certificate footer under 200 characters.' };
  }

  // A report number prefix is letters only — it is printed in the corner of a
  // statutory report as LET010023/1, and digits there would be read as part of
  // the number itself. Blank is allowed: the portal derives initials from the
  // organisation's name instead.
  if (reportPrefixRaw && !/^[A-Z]{1,8}$/.test(reportPrefixRaw)) {
    return { error: 'The report number prefix is letters only, e.g. LET.' };
  }
  if (reportStartRaw && !/^[0-9]{1,6}$/.test(reportStartRaw)) {
    return { error: 'Report number starts at must be a whole number between 1 and 999999.' };
  }

  const user = await requireAdmin();

  try {
    await withTenant(tenantOf(user), async (c) => {
      // Merging rather than replacing: brand_json may carry keys this form does
      // not own, and a save of four fields should not silently drop them.
      await c.query(
        `UPDATE organisations
            SET brand_json = coalesce(brand_json, '{}'::jsonb)
                             || jsonb_build_object(
                                  'brand', $1::text,
                                  'brand_ink', $2::text,
                                  'logo_url', $3::text,
                                  'wordmark', $4::text
                                )
          WHERE id = $5`,
        [brand, brandInk, logoUrl, wordmark, user.organisationId]
      );
      // The footer prints under "Name and address of employer or persons making
      // and authenticating this report". Merged, not replaced, so it cannot
      // clobber keys this screen does not own — certificate_footer_json was
      // added by migration 020 and may hold more than the address later.
      await c.query(
        `UPDATE organisations
            SET certificate_footer_json = coalesce(certificate_footer_json, '{}'::jsonb)
                                            || jsonb_build_object('address', $1::text)
          WHERE id = $2`,
        [certFooter, user.organisationId]
      );
      // The report number is the portal's, not the examiner's (Larkin, 22 Dec
      // 2026: "Q4 portal generated"): lib/report-number.ts reads these two keys
      // when it stamps a new examination. Stored on certificate_header_json,
      // which is already the organisation's certificate wording block and is
      // already guarded by guard_organisation_writes(). A blank prefix is
      // removed rather than stored as '' so the derivation from the name is
      // what runs.
      await c.query(
        `UPDATE organisations
            SET certificate_header_json =
                  (coalesce(certificate_header_json, '{}'::jsonb)
                    - 'report_prefix' - 'report_start')
                  || CASE WHEN $1::text <> ''
                          THEN jsonb_build_object('report_prefix', $1::text)
                          ELSE '{}'::jsonb END
                  || CASE WHEN $2::text <> ''
                          THEN jsonb_build_object('report_start', $2::int)
                          ELSE '{}'::jsonb END
          WHERE id = $3`,
        [reportPrefixRaw, reportStartRaw === '' ? null : reportStartRaw, user.organisationId]
      );
      // The trigger writes the audit row; it names the columns that changed.
    });
  } catch (err) {
    const e = err as { message?: string };
    if (e.message?.includes('brand_json_is_tenant_theme')) {
      return {
        error:
          'That payload was refused: a brand may set a colour and a logo, not a status colour.',
      };
    }
    if (e.message?.includes('organisations_admin_only')) {
      return { error: 'Only an administrator may change the organisation’s branding.' };
    }
    return { error: 'The branding could not be saved.' };
  }

  // The brand is read in the root layout, so every page is affected.
  revalidatePath('/', 'layout');
  return { ok: 'Branding saved.' };
}
