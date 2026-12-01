import { notFound } from 'next/navigation';

/**
 * M00 system test (R3 #3): any address no page matches (e.g. /campaigns, not built yet) shows the
 * app's own "Page not found" inside the shell, after the shell's sign-in check.
 */
export default function MissingPage(): never {
  notFound();
}
