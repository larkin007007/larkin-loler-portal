import type { Metadata } from 'next';
import './globals.css';
import { getBrand, brandStyle } from '@/lib/brand';

export const metadata: Metadata = {
  title: 'LOLER Inspection Portal',
  description: 'Thorough examination records for lifting equipment.',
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
