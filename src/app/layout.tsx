import type { Metadata, Viewport } from 'next';
import './globals.css';
import { getBrand, brandStyle } from '@/lib/brand';

export const metadata: Metadata = {
  title: 'LOLER Inspection Portal',
  description: 'Thorough examination records for lifting equipment.',
};

/**
 * THE MOBILE LAYOUT BUG, FOUND.
 *
 * Larkin, 17 Dec 2026: "I can't access the right hand of screen on Samsung S24
 * Ultra in either portrait or landscape."
 *
 * There was no viewport export anywhere. Without one Next emits only the
 * default `<meta name="viewport" content="width=device-width, initial-scale=1">`
 * — which is present — but the app shell is a 220px side rail plus a table that
 * refuses to shrink (a `width: 100%` table with no wrapping cells has a real
 * min-content width well over 500px), and nothing in the CSS told the page it
 * was allowed to be narrower than that. On a 412px-wide phone that pushes the
 * right-hand columns off the canvas, and because the *document* is wider than
 * the screen the user can end up scrolled sideways with no way to reach the
 * last column.
 *
 * Two halves to the cure, and both are needed:
 *   1. this viewport — mobile-scaled, no zoom lock, `viewport-fit=cover` so a
 *      notched or rounded-corner phone does not clip the edge;
 *   2. the CSS in globals.css that lets the shell and the tables actually fit:
 *      a collapsing side rail under 900px, and every data table scrollable
 *      inside its own box rather than widening the page.
 *
 * Setting this here rather than per page is deliberate: the same shell wraps
 * /app, /portal and the public label page, so one declaration fixes all three.
 */
export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  // Not `maximumScale: 1`. Locking zoom is an accessibility failure (Ch.10) and
  // the examiners are in gloves in sunlight; being able to pinch in matters more
  // than stopping an accidental pinch.
  maximumScale: 5,
  userScalable: true,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

/**
 * The root layout is where the theme and the brand are applied.
 *
 * THEME ("paper" | "workshop" | "hivis") is a per-USER setting (users.theme,
 * migration 012), defaulted to hivis for examiners (013) because an examiner
 * works outdoors, on a phone, in gloves. It goes on <html data-theme>, and the
 * CSS in globals.css overrides token VALUES from there — so no component needs
 * to know which theme it is in.
 *
 * BRAND (--brand, --brand-ink, --brand-logo) is per-ORGANISATION
 * (organisations.brand_json). It is one colour and one logo url. It cannot
 * reach a status colour: the CHECK from 012 refuses a brand payload that names
 * one, and the hivis/workshop status values below come from the design file,
 * not from the tenant.
 *
 * Both are read here rather than in a client component so the first paint is
 * already correct — no flash of the wrong palette on a phone in sunlight.
 * Any failure (no session, database down) falls back to paper and no brand:
 * a theme is not worth a 500.
 */
export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const brand = await getBrand(); // paper + no brand when signed out — total, never throws

  return (
    <html
      lang="en-GB"
      data-theme={brand.theme}
      style={brandStyle(brand) as React.CSSProperties}
    >
      <body>{children}</body>
    </html>
  );
}
