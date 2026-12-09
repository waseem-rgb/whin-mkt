'use client';

// Platform admins: the authenticator app (TOTP) on top of the emailed sign-in code. The first visit
// to /platform sets it up (QR code, or the key typed by hand, then one code); after that every new
// session enters one code before the platform pages open.
import { Button, Card, PageHeader, TextField } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { type FormEvent, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';

type SetUp = { secret: string; otpauthUrl: string; qr: string };

/** The key in groups of four, easier to type. */
function grouped(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

export function PlatformAuthenticator(props: { enrolled: boolean }) {
  const { t } = useI18n();
  const router = useRouter();
  const [setUp, setSetUp] = useState<SetUp | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setError(null);
    const result = await api<SetUp>('/v1/platform/authenticator/setup', { method: 'POST', body: {} });
    setBusy(false);
    if (result.ok) setSetUp(result.data);
    else setError(result.problem.message);
  }

  async function verify(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{6}$/.test(code)) {
      setError(t('platform.totp.codeFormat'));
      return;
    }
    setBusy(true);
    setError(null);
    const result = await api('/v1/platform/authenticator/verify', { method: 'POST', body: { code } });
    if (result.ok) {
      router.refresh();
      return;
    }
    setBusy(false);
    setCode('');
    setError(result.problem.fields[0]?.message ?? result.problem.message);
  }

  const codeForm = (
    <form className="platform-totp-form" noValidate onSubmit={(event) => void verify(event)}>
      <TextField
        label={t('platform.totp.code')}
        inputMode="numeric"
        autoComplete="one-time-code"
        maxLength={6}
        value={code}
        error={error ?? undefined}
        onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
      />
      <Button type="submit" variant="primary" loading={busy}>
        {t('platform.totp.verify')}
      </Button>
    </form>
  );

  return (
    <>
      <PageHeader title={t('platform.title')} subtitle={t(props.enrolled ? 'platform.totp.enterSubtitle' : 'platform.totp.setUpSubtitle')} />
      {props.enrolled ? (
        <Card title={t('platform.totp.enterTitle')} icon="lock">
          <p>{t('platform.totp.enterText')}</p>
          {codeForm}
        </Card>
      ) : !setUp ? (
        <Card title={t('platform.totp.setUpTitle')} icon="lock">
          <p>{t('platform.totp.setUpText')}</p>
          {error && <p className="platform-totp-error" role="alert">{error}</p>}
          <Button variant="primary" loading={busy} onClick={() => void start()}>
            {t('platform.totp.start')}
          </Button>
        </Card>
      ) : (
        <Card title={t('platform.totp.setUpTitle')} icon="lock">
          <ol className="platform-totp-steps">
            <li>
              <p>{t('platform.totp.scan')}</p>
              <img className="platform-totp-qr" src={setUp.qr} width={200} height={200} alt={t('platform.totp.qrAlt')} />
            </li>
            <li>
              <p>{t('platform.totp.manual')}</p>
              <p>
                <code className="platform-totp-secret" dir="ltr">
                  {grouped(setUp.secret)}
                </code>
              </p>
              <p className="muted">
                <a href={setUp.otpauthUrl}>{t('platform.totp.openApp')}</a>
              </p>
            </li>
            <li>
              <p>{t('platform.totp.confirm')}</p>
              {codeForm}
            </li>
          </ol>
        </Card>
      )}
    </>
  );
}
