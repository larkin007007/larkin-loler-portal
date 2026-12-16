import { cache } from 'react';
import { getSession, tenantOf, type SessionUser } from './auth';
import { withTenant } from './db';

/**
 * The organisation's brand, and the signed-in user's theme.
 *
 * Both live on different rows — brand_json on the organisation, theme on the
 * user — and both are needed by the layout (to set <html data-theme> and the
 * --accent custom property on the first paint) and by the Shell (to draw the
 * logo). `cache()` keeps that to one query per request.
 *
 * Deliberately total: every field may be null and every caller must cope.
 * A brand is not worth failing a page for.
 */
export type Brand = {
  theme: 'paper' | 'workshop' | 'hivis';
  /* the one tenant colour, "the red pill" in the Larkin wordmark */
  brand: string | null;
  brandInk: string | null;
  logoUrl: string | null;
  wordmark: string | null;
  organisationName: string | null;
};

const EMPTY: Brand = {
  theme: 'paper',
  brand: null,
  brandInk: null,
  logoUrl: null,
  wordmark: null,
  organisationName: null,
};

/** Only a colour literal is allowed into a style attribute. */
function colour(v: string | null): string | null {
  return v && /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : null;
}

export const getBrand = cache(async (user?: SessionUser | null): Promise<Brand> => {
  try {
    const u = user ?? (await getSession());
    if (!u) return EMPTY;

    const row = await withTenant(tenantOf(u), async (c) => {
      const { rows } = await c.query(
        `SELECT u.theme,
                o.name                        AS organisation_name,
                o.brand_json ->> 'brand'      AS brand,
                o.brand_json ->> 'brand_ink'  AS brand_ink,
                o.brand_json ->> 'logo_url'   AS logo_url,
                o.brand_json ->> 'wordmark'   AS wordmark
           FROM users u
           JOIN organisations o ON o.id = u.organisation_id
          WHERE u.id = $1`,
        [u.userId]
      );
      return rows[0];
    });

    if (!row) return EMPTY;

    const theme =
      row.theme === 'workshop' || row.theme === 'hivis' ? row.theme : ('paper' as const);

    return {
      theme,
      brand: colour(row.brand),
      brandInk: colour(row.brand_ink),
      logoUrl: typeof row.logo_url === 'string' && row.logo_url.startsWith('/') ? row.logo_url : null,
      wordmark: typeof row.wordmark === 'string' ? row.wordmark : null,
      organisationName: row.organisation_name ?? null,
    };
  } catch {
    // No session (login page), no database, or 012 not applied yet.
    return EMPTY;
  }
});

/** The inline style that carries the tenant colour into the token contract. */
export function brandStyle(b: Brand): Record<string, string> {
  const style: Record<string, string> = {};
  if (b.brand) {
    style['--accent'] = b.brand;
    style['--focus'] = b.brand;
  }
  if (b.brandInk) style['--accent-text'] = b.brandInk;
  return style;
}
