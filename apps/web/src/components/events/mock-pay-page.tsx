import '../../app/f/forms-public.css';
import '../../app/e/events-public.css';
import { Amount, Card, EmptyState, StatusChip } from '@whinora/whin-ui';
import { MockPayButtons } from '@/components/events/event-public';
import { WhinUiProviders } from '@/components/whin-ui-providers';
import { type MessageKey, MESSAGES } from '@/i18n/catalogue';
import { amountDigits } from '@/i18n/format';
import { I18nProvider } from '@/i18n/i18n-provider';
import { directionOf, isLocale, type Locale } from '@/i18n/locale-basics';
import { translator } from '@/i18n/translate';
import { groupingOf, keyOf, type MockCheckout, type MockFinancePay } from '@/lib/events';
import { loadMockPayment } from '@/lib/public-form-server';

/**
 * M14-02: the local mock payment pages. The built-in gateway's hosted checkout (standalone) and the
 * WHIN-Finance payment link (linked) as their mocks serve them on this computer: the amount, what it
 * is for, and buttons instead of a card form. Never in production (the API refuses).
 */
export async function MockPayPage(props: { kind: 'gateway' | 'finance'; token: string; lang?: string }) {
  const data = await loadMockPayment(props.kind, props.token);
  const shown: Locale = data?.language ?? (isLocale(props.lang) ? props.lang : 'en');
  const t = translator(MESSAGES[shown]);
  const done = data ? (props.kind === 'gateway' ? (data as MockCheckout).status === 'succeeded' || (data as MockCheckout).status === 'failed' : (data as MockFinancePay).status !== 'pending') : false;
  const status = data ? (props.kind === 'gateway' ? (data as MockCheckout).orderStatus : (data as MockFinancePay).status) : 'pending';
  return (
    <main className="form-page" lang={shown} dir={directionOf(shown)}>
      <div className="form-sheet">
        {data ? (
          <I18nProvider locale={shown} messages={MESSAGES[shown]}>
            <WhinUiProviders>
              <p className="form-brand">{t(props.kind === 'gateway' ? 'events.pay.gatewayName' : 'events.pay.financeName')}</p>
              <header className="event-hero">
                <StatusChip tone={status === 'paid' ? 'success' : status === 'failed' ? 'error' : 'info'}>{t(`events.order.${keyOf(status)}` as MessageKey)}</StatusChip>
                <h1>{t('events.pay.title')}</h1>
                <p className="event-mock-note">{t('events.pay.mockNote')}</p>
              </header>
              <Card>
                <div className="events-stack">
                  <div className="event-pay-summary">
                    <span className="muted">{data.description}</span>
                    <span className="event-pay-total">
                      <Amount value={amountDigits(data.amount, data.currency, groupingOf(data.currency))} currency={data.currency} />
                    </span>
                    {props.kind === 'finance' && (data as MockFinancePay).invoiceNumber && <span className="muted">{t('events.pay.invoice', { number: (data as MockFinancePay).invoiceNumber ?? '' })}</span>}
                  </div>
                  <MockPayButtons kind={props.kind} token={props.token} language={shown} returnUrl={data.returnUrl} done={done} />
                </div>
              </Card>
            </WhinUiProviders>
          </I18nProvider>
        ) : (
          <Card>
            <EmptyState icon="warning" title={t('events.pay.missingTitle')} text={t('events.pay.missingText')} />
          </Card>
        )}
      </div>
    </main>
  );
}
