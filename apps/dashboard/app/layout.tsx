import type { ReactNode } from 'react';
import './globals.css';

export const metadata = {
  title: 'Αποστολή — Control Panel',
  description: 'Έκδοση αποδείξεων myDATA + ετικετών BOX NOW',
};

// PII + tax data: never let an intermediary cache dashboard responses.
export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="el">
      <body>{children}</body>
    </html>
  );
}
