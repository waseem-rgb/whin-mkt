import './shell.css';
import type { ReactNode } from 'react';
import { AppShell } from '@/components/app-shell';
import { currentTheme } from '@/lib/appearance-server';

// Every app page sits in the WHIN shell (header, Menu, phone tab bar). Sign-in pages (M00-04) live
// outside this group. The Inbox count comes from the Inbox API with M00-08.
export default async function AppLayout({ children }: { children: ReactNode }) {
  return <AppShell theme={await currentTheme()}>{children}</AppShell>;
}
