import type { Metadata } from 'next';

/**
 * The SQL download page is a deployment convenience, not a public page.
 * noindex it explicitly — robots.txt already disallows it, but a link pasted
 * into a chat should not become a search result.
 */
export const metadata: Metadata = {
  title: 'Deployment SQL — Larkin LOLER',
  robots: { index: false, follow: false },
};

export default function SqlLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return children;
}
