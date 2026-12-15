import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'LOLER Inspection Portal',
  description: 'Thorough examination records for lifting equipment.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-GB">
      <body>{children}</body>
    </html>
  );
}
