import { redirect } from 'next/navigation';

/** Settings opens on the company page. */
export default function SettingsPage() {
  redirect('/settings/company');
}
