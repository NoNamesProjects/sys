import type { ReactNode } from 'react';
import { Inter } from 'next/font/google';
import { BRAND } from '@/lib/brand';
import './globals.css';

const inter = Inter({ subsets: ['latin', 'greek'], variable: '--font-inter', display: 'swap' });

export const metadata = {
  title: BRAND.title,
  description: BRAND.description,
  icons: { icon: '/favicon.svg' },
};

// PII + tax data: never let an intermediary cache dashboard responses.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="el" className={inter.variable}>
      <body>{children}</body>
    </html>
  );
}
