'use client';

import { Button, Card, FactList, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { formatNumber, type Grouping } from '@/i18n/format';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type ContactLoyalty, textIn } from '@/lib/loyalty';

/**
 * The loyalty balance on a contact (M15-01): balance, tier and referral code, or "Enrol"; staff can
 * record the code of the member who referred a new customer (M15-03).
 */
export function ContactLoyaltyCard(props: { contactId: string; data: ContactLoyalty; grouping: Grouping; active: boolean }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const { programme, member } = props.data;
  if (!programme) return null;
  const name = textIn(programme.name, locale);

  async function post(kind: string, path: string, body: unknown, message: string) {
    setBusy(kind);
    setProblem(null);
    const result = await api(path, { method: 'POST', body });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message });
    setCode('');
    router.refresh();
  }

  return (
    <Card title={`${t('loyalty.contact.title')} · ${name}`} titleAs="h2" icon="mkt-loyalty">
      {member ? (
        <>
          <FactList
            facts={[
              { id: 'balance', label: t('loyalty.members.balance'), value: <bdi>{formatNumber(member.balance, props.grouping)}</bdi> },
              { id: 'tier', label: t('loyalty.members.tier'), value: member.tier ? <StatusChip tone="info" icon="star">{textIn(member.tier.name, locale)}</StatusChip> : '—' },
              { id: 'code', label: t('loyalty.member.code'), value: member.referralCode ?? '—', ltr: true },
            ]}
          />
          <Link href={`/loyalty?member=${member.id}`}>
            {t('loyalty.contact.open')}
          </Link>
        </>
      ) : (
        <div className="loyalty-stack">
          <p className="muted">{t('loyalty.contact.notMember', { programme: name })}</p>
          {props.data.canEnrol && props.active && (
            <div className="loyalty-inline">
              <Button loading={busy === 'enrol'} onClick={() => void post('enrol', '/v1/loyalty/members', { contactId: props.contactId }, t('loyalty.saved'))}>
                {t('loyalty.contact.enrol')}
              </Button>
              <TextField label={t('loyalty.contact.referralCode')} dir="ltr" value={code} maxLength={10} error={errors.code ?? errors.contactId} onChange={(event) => setCode(event.target.value.toUpperCase())} />
              <Button disabled={code.trim().length !== 10} loading={busy === 'referral'} onClick={() => void post('referral', '/v1/loyalty/referrals', { code, contactId: props.contactId }, t('loyalty.contact.referralRecorded'))}>
                {t('loyalty.contact.recordReferral')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}
