'use client';

import { Button, buttonClass, Card, EmptyState, ErrorState, Icon, Skeleton } from '@whinora/whin-ui';
import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { api } from '@/lib/api-client';
import { useI18n } from '@/i18n/i18n-provider';

// M00 system test (R3 #1, #3): the app's own not-found, error and loading states (handbook §9),
// in the person's language, from whin-ui's state components. Client components, so server pages
// never call whin-ui's client-only helpers (such as buttonClass) themselves.

/** Inside the shell the page already has its <main>; outside it (`standalone`) the state brings one. */
function Frame(props: { standalone?: boolean; label?: string; children: ReactNode }) {
  if (!props.standalone) return <div className="page-state" aria-label={props.label}>{props.children}</div>;
  return (
    <main className="page" id="main" aria-label={props.label}>
      {props.children}
    </main>
  );
}

/** "Page not found" with a way back. `title`/`backHref`/`backLabel` adapt it (e.g. an Inbox request). */
export function NotFoundState(props: { title?: string; text?: string; backHref?: string; backLabel?: string; icon?: 'inbox' | 'empty'; standalone?: boolean }) {
  const { t } = useI18n();
  return (
    <Frame standalone={props.standalone}>
      <Card>
        <EmptyState
          icon={props.icon ?? 'empty'}
          titleAs="h1"
          title={props.title ?? t('page.notFoundTitle')}
          text={props.text ?? (props.title ? undefined : t('page.notFoundText'))}
          action={
            <Link className={buttonClass('outline')} href={props.backHref ?? '/'}>
              {props.backHref ? null : <Icon name="home" size={18} />}
              {props.backLabel ?? t('page.backHome')}
            </Link>
          }
        />
      </Card>
    </Frame>
  );
}

/** A page failed to load: what happened, Try again, and the reference to quote. */
export function PageErrorState(props: { reset: () => void; digest?: string; standalone?: boolean }) {
  const { t } = useI18n();
  return (
    <Frame standalone={props.standalone}>
      <Card>
        <ErrorState
          titleAs="h1"
          title={t('page.errorTitle')}
          text={t('page.errorText')}
          requestId={props.digest}
          retryLabel={t('page.tryAgain')}
          onRetry={props.reset}
        />
      </Card>
    </Frame>
  );
}

/** While a page loads: a skeleton with a spoken "Loading the page". */
export function PageLoadingState() {
  const { t } = useI18n();
  return (
    <Frame label={t('page.loading')}>
      <Skeleton blocks={1} lines={5} />
    </Frame>
  );
}

/** R1 CW-1: the open company is one the person has left; they pick another (never chosen for them). */
export function CompanyChoice(props: { companies: { id: string; displayName: string }[] }) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  async function open(companyId: string) {
    setBusy(true);
    const result = await api('/v1/session/company', { method: 'PUT', body: { companyId } });
    if (result.ok) window.location.assign('/');
    else setBusy(false);
  }
  return (
    <Frame standalone>
      <Card>
        <EmptyState
          icon="users-roles"
          titleAs="h1"
          title={t('page.chooseCompanyTitle')}
          text={t('page.chooseCompanyText')}
          action={
            <div className="page-state-actions">
              {props.companies.map((company) => (
                <Button key={company.id} variant="primary" disabled={busy} onClick={() => open(company.id)}>
                  {t('page.openCompany', { company: company.displayName })}
                </Button>
              ))}
            </div>
          }
        />
      </Card>
    </Frame>
  );
}
