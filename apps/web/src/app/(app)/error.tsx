'use client';

import { PageErrorState } from '@/components/page-states';

/** M00 system test (R3 #3): a page inside the shell failed; the shell stays, with Try again. */
export default function AppError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <PageErrorState reset={props.reset} digest={props.error.digest} />;
}
