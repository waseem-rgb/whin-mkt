import './auth.css';
import type { ReactNode } from 'react';
import { AuthLayout } from '@/components/auth-forms';

/** Sign in, the two-step code and invitations (M00-04): the handbook sign-in layout, no menu. */
export default function Layout({ children }: { children: ReactNode }) {
  return <AuthLayout>{children}</AuthLayout>;
}
