import { PageLoadingState } from '@/components/page-states';

/** M00 system test (R3 #3): shown inside the shell while a settings page loads. (Not at the app level: a streamed page could no longer answer 404 for "not found".) */
export default function AppLoading() {
  return <PageLoadingState />;
}
