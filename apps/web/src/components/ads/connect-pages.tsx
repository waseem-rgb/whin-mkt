'use client';

import { Button, buttonClass, Card, CheckboxField, EmptyState, PageHeader } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import type { AccountState, Grant, MockConsent as Consent } from '@/lib/ads';
import { api } from '@/lib/api-client';

const PLATFORM = /^(google|meta|linkedin|tiktok)$/;

function BackLink() {
  const { t } = useI18n();
  return (
    <Link className={buttonClass('outline')} href="/ads?tab=accounts">
      {t('ads.mock.back')}
    </Link>
  );
}

/**
 * M13-01: the mock ad platform's consent page (no real platform is called). Shows the app asking,
 * the permissions and the login; Allow or Deny sends the person back with a code or a refusal.
 */
export function MockConsent(props: { platform: string; state: string }) {
  const { t } = useI18n();
  const [consent, setConsent] = useState<Consent | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const valid = PLATFORM.test(props.platform) && props.state.length > 0;

  useEffect(() => {
    if (!valid) return;
    void api<Consent>(`/v1/ads/mock/${props.platform}/consent?state=${encodeURIComponent(props.state)}`).then((result) => {
      if (result.ok) setConsent(result.data);
      else setFailed(result.problem.message);
    });
  }, [props.platform, props.state, valid]);

  async function answer(allow: boolean) {
    setBusy(true);
    const result = await api<{ redirectUrl: string }>(`/v1/ads/mock/${props.platform}/authorize`, { method: 'POST', body: { state: props.state, allow } });
    if (result.ok) window.location.assign(result.data.redirectUrl);
    else {
      setBusy(false);
      setFailed(result.problem.message);
    }
  }

  const platformName = valid ? t(`ads.platform.${props.platform}` as MessageKey) : props.platform;
  if (!valid || failed)
    return (
      <div className="ads-consent">
        <EmptyState title={t('ads.mock.failedTitle')} text={failed ?? t('ads.mock.invalid')} action={<BackLink />} />
      </div>
    );
  return (
    <div className="ads-consent ads-stack">
      <PageHeader title={t('ads.mock.title', { platform: platformName })} />
      <p className="ads-banner">{t('ads.mock.banner')}</p>
      {!consent ? (
        <p className="ads-muted">{t('ads.loading')}</p>
      ) : (
        <Card title={t('ads.mock.asks', { app: consent.appName })}>
          <div className="ads-stack">
            <p>{t(consent.reconnect ? 'ads.mock.reconnectText' : 'ads.mock.text', { platform: platformName })}</p>
            <p className="ads-muted">
              {t('ads.mock.login')} <bdi dir="ltr">{consent.login}</bdi>
            </p>
            <ul className="ads-scopes">
              {consent.scopes.map((scope) => (
                <li key={scope}>
                  <bdi dir="ltr">{scope}</bdi>
                </li>
              ))}
            </ul>
            <div className="ads-inline">
              <Button loading={busy} onClick={() => void answer(false)}>
                {t('ads.mock.deny')}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void answer(true)}>
                {t('ads.mock.allow')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/** OAuth states whose callback was already sent (module level: survives a remount). */
const answered = new Set<string>();

/**
 * M13-01: back from the platform. The API exchanges the code (tokens stay there). A reconnect goes
 * straight back to the account; a new connection goes on to the account picker.
 */
export function ConnectCallback(props: { state: string; code: string | null; error: string | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const [failed, setFailed] = useState<string | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current || answered.has(props.state)) return;
    sent.current = true;
    answered.add(props.state);
    const body = { state: props.state, ...(props.code ? { code: props.code } : {}), ...(props.error ? { error: props.error } : {}) };
    void api<{ picker?: Grant; reconnected?: { id: string } }>('/v1/ads/accounts/callback', { method: 'POST', body }).then((result) => {
      if (!result.ok) return setFailed(result.problem.message);
      if (result.data.reconnected) router.replace(`/ads?tab=accounts&connected=${result.data.reconnected.id}`);
      else if (result.data.picker) router.replace(`/ads/connect/pick/${result.data.picker.id}`);
    });
  }, [props, router]);

  return (
    <div className="ads-consent">
      {failed ? <EmptyState title={t('ads.connect.failedTitle')} text={failed} action={<BackLink />} /> : <p className="ads-muted">{t('ads.connect.finishing')}</p>}
    </div>
  );
}

/**
 * M13-01: the account picker. The login's ad accounts; those already here are shown and cannot be
 * picked again; an account in another currency is marked (its spend is not added to budgets).
 */
export function AccountPicker(props: { grant: Grant | null }) {
  const { t } = useI18n();
  const router = useRouter();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const grant = props.grant;
  if (!grant)
    return (
      <div className="ads-consent">
        <EmptyState title={t('ads.picker.goneTitle')} text={t('ads.picker.goneText')} action={<BackLink />} />
      </div>
    );
  const platformName = t(`ads.platform.${grant.platform}` as MessageKey);

  async function add() {
    if (!grant) return;
    setBusy(true);
    setProblem(null);
    const result = await api<{ items: { id: string; state: AccountState }[] }>(`/v1/ads/grants/${grant.id}/accounts`, { method: 'POST', body: { externalIds: picked } });
    if (!result.ok) {
      setBusy(false);
      return setProblem(result.problem.fields[0]?.message ?? result.problem.message);
    }
    router.replace(`/ads?tab=accounts&connected=${result.data.items[0]?.id ?? ''}`);
  }

  return (
    <div className="ads-consent ads-stack">
      <PageHeader title={t('ads.picker.title', { platform: platformName })} subtitle={t('ads.picker.subtitle', { brand: grant.brand.name })} />
      <Card title={t('ads.picker.choose')}>
        <div className="ads-stack">
          {grant.choices.map((choice) => (
            <div key={choice.externalId}>
              <CheckboxField
                label={t('ads.picker.choice', { name: choice.name, currency: choice.currency })}
                checked={picked.includes(choice.externalId)}
                disabled={choice.connected}
                onChange={(event) => setPicked((now) => (event.target.checked ? [...now, choice.externalId] : now.filter((id) => id !== choice.externalId)))}
              />
              <p className="ads-muted">
                <bdi dir="ltr" className="ads-code">{choice.externalId}</bdi>
                {choice.connected && ` · ${t('ads.picker.already')}`}
                {choice.otherCurrency && ` · ${t('ads.picker.otherCurrency', { currency: grant.companyCurrency })}`}
              </p>
            </div>
          ))}
          <p className="ads-muted">{t('ads.picker.syncNote')}</p>
          {problem && (
            <p role="alert" className="field-error">
              {problem}
            </p>
          )}
          <div className="ads-inline">
            <BackLink />
            <Button variant="primary" loading={busy} disabled={picked.length === 0} onClick={() => void add()}>
              {t('ads.picker.add', { n: String(picked.length) })}
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
