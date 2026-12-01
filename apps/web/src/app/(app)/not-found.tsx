import { NotFoundState } from '@/components/page-states';

/** M00 system test (R3 #3): an unknown address or a record you cannot see, inside the WHIN shell. */
export default function AppNotFound() {
  return <NotFoundState />;
}
