'use client';

import { Button, Card, CheckboxField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import type { ApprovalRules } from '@/lib/campaigns';

/** M04-04: Settings → Roles & limits → Campaign approval (an Owner changes it). */
export function CampaignApprovalRules(props: { rules: ApprovalRules }) {
  const { t } = useI18n();
  const toast = useToast();
  const [always, setAlways] = useState(props.rules.always);
  const [audience, setAudience] = useState(props.rules.maxAudience === null ? '' : String(props.rules.maxAudience));
  const [budget, setBudget] = useState(props.rules.maxBudget ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const edit = props.rules.can.edit;

  async function save() {
    const result = await api<ApprovalRules>('/v1/campaigns/approval-rules', {
      method: 'PUT',
      body: { always, maxAudience: audience.trim() === '' ? null : /^\d+$/.test(audience.trim()) ? Number(audience.trim()) : -1, maxBudget: budget.trim() === '' ? null : budget.trim() },
    });
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setErrors({});
    toast.show({ tone: 'success', message: t('campaigns.rules.saved') });
  }

  return (
    <Card title={t('campaigns.rules.title')} className="campaign-rules">
      <p className="campaign-muted">{t('campaigns.rules.text')}</p>
      {!edit && <p className="campaign-muted">{t('campaigns.rules.ownerOnly')}</p>}
      <div className="campaign-form">
        <CheckboxField label={t('campaigns.rules.always')} checked={always} disabled={!edit} onChange={(e) => setAlways(e.target.checked)} />
        <div className="campaign-row">
          <TextField label={t('campaigns.rules.maxAudience')} value={audience} inputMode="numeric" dir="ltr" readOnly={!edit} help={t('campaigns.rules.noLimit')} error={errors.maxAudience} onChange={(e) => setAudience(e.target.value)} />
          <TextField label={t('campaigns.rules.maxBudget', { currency: props.rules.currency })} value={budget} inputMode="decimal" dir="ltr" readOnly={!edit} help={t('campaigns.rules.noLimit')} error={errors.maxBudget} onChange={(e) => setBudget(e.target.value)} />
        </div>
        {edit && (
          <div className="campaign-actions campaign-save-row">
            <Button variant="primary" onClick={() => void save()}>
              {t('campaigns.rules.save')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}
