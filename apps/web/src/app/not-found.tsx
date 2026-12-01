import { NotFoundState } from '@/components/page-states';

/** M00 system test (R3 #3): an unknown address or a record you cannot see, outside the shell (signed-out pages). */
export default function AppNotFound() {
  return <NotFoundState standalone />;
}
