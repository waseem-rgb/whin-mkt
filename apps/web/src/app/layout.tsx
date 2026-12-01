import '@whinora/whin-ui/tokens.css';
import '@whinora/whin-ui/components.css';
import '@whinora/whin-ui/shell.css';
import './globals.css';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';

export const metadata: Metadata = {
  title: 'WHIN-MKT',
  description: 'WHINERP marketing — from budget to ROI',
};

// Language, direction and theme switching come with M00-06 (languages) and M00-03 (shell).
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" dir="ltr">
      <body>{children}</body>
    </html>
  );
}
