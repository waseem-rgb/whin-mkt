'use client';

import { Button, buttonClass, Card, EmptyState, PageHeader } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { ConnectorDetail } from '@/lib/connectors';

const PROVIDER = /^[a-z][a-z0-9_]{1,39}$/;

/** M22-01: the mock provider's consent screen. Allow asks the API for a signed code and returns. */
export function MockConnectorConsent(props: { provider: string; state: string }) {
  const { t } = useI18n();
  const [detail, setDetail] = useState<ConnectorDetail | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = PROVIDER.test(props.provider) && props.state.length >= 20;

  useEffect(() => {
    if (!valid) return;
    void api<ConnectorDetail>(`/v1/connectors/${props.provider}`).then((result) => {
      if (result.ok) setDetail(result.data);
      else setFailed(result.problem.message);
    });
  }, [props.provider, valid]);

  async function allow() {
    setBusy(true);
    const result = await api<{ code: string }>(`/v1/connectors/${props.provider}/oauth/mock-consent`, { method: 'POST', body: { state: props.state } });
    if (!result.ok) {
      setBusy(false);
      setFailed(result.problem.message);
      return;
    }
    window.location.assign(`/settings/connectors/callback?state=${encodeURIComponent(props.state)}&code=${encodeURIComponent(result.data.code)}`);
  }

  if (!valid || failed)
    return (
      <EmptyState
        title={t('hub.consent.failedTitle')}
        text={failed ?? t('hub.consent.invalid')}
        action={
          <Link className={buttonClass('outline')} href="/settings/connectors">
            {t('hub.backToList')}
          </Link>
        }
      />
    );
  return (
    <div className="hub-consent">
      <PageHeader title={t('hub.consent.title', { name: detail?.name ?? '' })} />
      <p className="hub-consent-banner">{t('hub.consent.banner')}</p>
      <Card title={t('hub.consent.asks', { name: detail?.name ?? '' })}>
        <p>{t('hub.consent.text', { name: detail?.name ?? '' })}</p>
        <div className="hub-actions">
          <Button variant="primary" loading={busy} disabled={!detail} onClick={() => void allow()}>
            {t('hub.consent.allow')}
          </Button>
          <Link className={buttonClass('outline')} href={`/settings/connectors/callback?error=access_denied&state=${encodeURIComponent(props.state)}`}>
            {t('hub.consent.deny')}
          </Link>
        </div>
      </Card>
    </div>
  );
}

/** M22-01: back from the provider: finish the connection once, then open the connector's page. */
export function ConnectorCallback(props: { state: string; code: string; denied: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [failed, setFailed] = useState<string | null>(props.denied ? t('hub.callback.denied') : null);
  const sent = useRef(false);

  useEffect(() => {
    if (props.denied || sent.current) return;
    sent.current = true;
    if (!props.state || !props.code) {
      setFailed(t('hub.consent.invalid'));
      return;
    }
    void api<ConnectorDetail>('/v1/connectors/oauth/callback', { method: 'POST', body: { state: props.state, code: props.code } }).then((result) => {
      if (result.ok) router.replace(`/settings/connectors/${result.data.provider}`);
      else setFailed(result.problem.message);
    });
  }, [props.code, props.denied, props.state, router, t]);

  if (failed)
    return (
      <EmptyState
        title={t('hub.consent.failedTitle')}
        text={failed}
        action={
          <Link className={buttonClass('outline')} href="/settings/connectors">
            {t('hub.backToList')}
          </Link>
        }
      />
    );
  return <p role="status">{t('hub.callback.working')}</p>;
}
