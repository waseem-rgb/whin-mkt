'use client';

import { PageErrorState } from '@/components/page-states';

/** M00 system test (R3 #3): a page outside the shell (or the shell itself) failed. */
export default function AppError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <PageErrorState standalone reset={props.reset} digest={props.error.digest} />;
}
