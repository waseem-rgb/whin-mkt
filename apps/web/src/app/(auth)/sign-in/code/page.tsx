import { CodeForm } from '@/components/auth-forms';

export const dynamic = 'force-dynamic';

/** Step 2 of local sign-in: the 6-digit code sent by email (M00-04). */
export default async function SignInCodePage(props: { searchParams: Promise<{ next?: string }> }) {
  const search = await props.searchParams;
  return <CodeForm next={search.next} />;
}
