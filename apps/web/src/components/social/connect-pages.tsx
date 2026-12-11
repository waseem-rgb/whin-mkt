'use client';

import { Button, buttonClass, Card, EmptyState, PageHeader } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import type { MockConsent as Consent } from '@/lib/social';

const NETWORK = /^(facebook|instagram|linkedin|x|youtube|tiktok)$/;

/**
 * M12-01: the mock network's consent page. Shows the app asking, the permissions (scopes) and the
 * accounts the person could pick; Allow or Deny sends them back to WHIN-MKT with a code or a refusal.
 */
export function MockConsent(props: { network: string; state: string }) {
  const { t } = useI18n();
  const [consent, setConsent] = useState<Consent | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [account, setAccount] = useState(0);
  const [busy, setBusy] = useState(false);
  const valid = NETWORK.test(props.network) && props.state.length > 0;

  useEffect(() => {
    if (!valid) return;
    void api<Consent>(`/v1/social/mock/${props.network}/consent?state=${encodeURIComponent(props.state)}`).then((result) => {
      if (result.ok) setConsent(result.data);
      else setFailed(result.problem.message);
    });
  }, [props.network, props.state, valid]);

  async function answer(allow: boolean) {
    setBusy(true);
    const result = await api<{ redirectUrl: string }>(`/v1/social/mock/${props.network}/authorize`, { method: 'POST', body: { state: props.state, account, allow } });
    if (result.ok) window.location.assign(result.data.redirectUrl);
    else {
      setBusy(false);
      setFailed(result.problem.message);
    }
  }

  const networkName = valid ? t(`social.network.${props.network}` as MessageKey) : props.network;
  if (!valid || failed)
    return (
      <div className="social-consent">
        <EmptyState
          title={t('social.mock.failedTitle')}
          text={failed ?? t('social.mock.invalid')}
          action={
            <Link className={buttonClass('outline')} href="/social?tab=accounts">
              {t('social.mock.back')}
            </Link>
          }
        />
      </div>
    );
  return (
    <div className="social-consent social-stack">
      <PageHeader title={t('social.mock.title', { network: networkName })} />
      <p className="social-consent-banner">{t('social.mock.banner')}</p>
      {!consent ? (
        <p className="social-muted">{t('social.account.loading')}</p>
      ) : (
        <Card title={t('social.mock.asks', { app: consent.appName })}>
          <div className="social-stack">
            <p>{t(consent.reconnect ? 'social.mock.reconnectText' : 'social.mock.text', { network: networkName })}</p>
            <ul className="social-scopes">
              {consent.scopes.map((scope) => (
                <li key={scope}>
                  <bdi dir="ltr">{scope}</bdi>
                </li>
              ))}
            </ul>
            <fieldset className="fieldset">
              <legend>{t('social.mock.pick')}</legend>
              {consent.accounts.map((one) => (
                <label key={one.index} className="field checkbox">
                  <input type="radio" name="mock-account" checked={account === one.index} onChange={() => setAccount(one.index)} />
                  <span>
                    <bdi>{one.displayName}</bdi> · <bdi dir="ltr">{one.handle}</bdi>
                  </span>
                </label>
              ))}
            </fieldset>
            <div className="social-inline">
              <Button loading={busy} onClick={() => void answer(false)}>
                {t('social.mock.deny')}
              </Button>
              <Button variant="primary" loading={busy} onClick={() => void answer(true)}>
                {t('social.mock.allow')}
              </Button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/** M12-01: back from the network — the code is exchanged by the API (tokens stay there), then to the account. */
/** OAuth states whose callback was already sent (module level: survives a remount). */
const answered = new Set<string>();

export function ConnectCallback(props: { state: string; code: string | null; error: string | null; network: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const [failed, setFailed] = useState<string | null>(null);
  const sent = useRef(false);

  useEffect(() => {
    // One callback request per state, also when development mode mounts the page twice (M12 CW11).
    if (sent.current || answered.has(props.state)) return;
    sent.current = true;
    answered.add(props.state);
    const body = { state: props.state, network: props.network, ...(props.code ? { code: props.code } : {}), ...(props.error ? { error: props.error } : {}) };
    void api<{ id: string }>('/v1/social/accounts/callback', { method: 'POST', body }).then((result) => {
      if (result.ok) router.replace(`/social?tab=accounts&connected=${result.data.id}`);
      else setFailed(result.problem.message);
    });
  }, [props, router]);

  return (
    <div className="social-consent">
      {failed ? (
        <EmptyState
          title={t('social.connect.failedTitle')}
          text={failed}
          action={
            <Link className={buttonClass('outline')} href="/social?tab=accounts">
              {t('social.mock.back')}
            </Link>
          }
        />
      ) : (
        <p className="social-muted">{t('social.connect.finishing')}</p>
      )}
    </div>
  );
}
