'use client';

import { Button } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';

/** The confirmation button on /unsubscribe/email/<token>: one press, no sign-in. */
export function EmailUnsubscribeButton(props: { token: string; brand: string }) {
  const { t } = useI18n();
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'error'>('idle');
  if (state === 'done') {
    return (
      <p className="preference-ok" role="status">
        {t('sends.unsubscribe.done', { brand: props.brand })}
      </p>
    );
  }
  return (
    <>
      {state === 'error' && (
        <p className="preference-error" role="alert">
          {t('sends.unsubscribe.failed')}
        </p>
      )}
      <Button
        variant="primary"
        disabled={state === 'busy'}
        onClick={async () => {
          setState('busy');
          try {
            const response = await fetch(`/api/v1/public/email/unsubscribe/${encodeURIComponent(props.token)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', cache: 'no-store' });
            setState(response.ok ? 'done' : 'error');
          } catch {
            setState('error');
          }
        }}
      >
        {t('sends.unsubscribe.button')}
      </Button>
    </>
  );
}
