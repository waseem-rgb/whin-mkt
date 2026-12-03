'use client';

import { Button, Card, SegmentedControl, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { UtmCheck, UtmRulesAnswer } from '@/lib/tracking';
import { useIssueText } from './links-panel';

const split = (text: string) =>
  text
    .split(/[\n,]+/)
    .map((item) => item.trim())
    .filter(Boolean);

/**
 * M11-03: the company's UTM naming rules (lower case only, the sources and mediums people may use,
 * one word separator) and a checker for tags typed by hand: paste an address, see what is wrong
 * and the fix. Everyone with campaigns:view reads and checks; company:edit changes the rules.
 */
export function UtmRulesPanel(props: { initial: UtmRulesAnswer }) {
  const { t } = useI18n();
  const toast = useToast();
  const issueText = useIssueText();
  const [rules, setRules] = useState(props.initial);
  const [sources, setSources] = useState(props.initial.sources.join('\n'));
  const [mediums, setMediums] = useState(props.initial.mediums.join('\n'));
  const [separator, setSeparator] = useState(props.initial.separator);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const [address, setAddress] = useState('');
  const [check, setCheck] = useState<UtmCheck | null>(null);
  const [checkProblem, setCheckProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const listError = (field: 'sources' | 'mediums') => errors[field] ?? (problem?.fields ?? []).filter((item) => item.field.startsWith(`${field}.`)).map((item) => `${split(field === 'sources' ? sources : mediums)[Number(item.field.split('.')[1])] ?? ''}: ${item.message}`).join(' ');

  async function save() {
    setBusy(true);
    setProblem(null);
    const result = await api<UtmRulesAnswer>('/v1/tracking/utm-rules', { method: 'PUT', body: { sources: split(sources), mediums: split(mediums), separator } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setRules(result.data);
    setSources(result.data.sources.join('\n'));
    setMediums(result.data.mediums.join('\n'));
    toast.show({ tone: 'success', message: t('tracking.rules.saved') });
  }

  async function runCheck() {
    setCheckProblem(null);
    const result = await api<UtmCheck>('/v1/tracking/utm/check', { method: 'POST', body: { url: address } });
    if (!result.ok) {
      setCheckProblem(result.problem);
      setCheck(null);
      return;
    }
    setCheck(result.data);
  }

  return (
    <div className="tracking-stack tracking-section">
      <Card title={t('tracking.utm.checkTitle')} titleAs="h2">
        <div className="tracking-stack">
          <p className="muted">{t('tracking.utm.checkIntro')}</p>
          <TextField label={t('tracking.utm.address')} dir="ltr" error={fieldErrors(checkProblem).url} value={address} onChange={(event) => setAddress(event.target.value)} />
          <div className="tracking-inline">
            <Button variant="primary" disabled={!address.trim()} onClick={() => void runCheck()}>
              {t('tracking.utm.check')}
            </Button>
          </div>
          {check && (
            <div role="status">
              {check.issues.length === 0 && check.similarCampaigns.length === 0 ? (
                <p>{t('tracking.utm.allGood')}</p>
              ) : (
                <ul className="tracking-issues">
                  {check.issues.map((issue) => (
                    <li key={`${issue.field}-${issue.kind}`}>{issueText(issue)}</li>
                  ))}
                  {check.similarCampaigns.map((similar) => (
                    <li key={similar}>{t('tracking.utm.similar', { value: similar })}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </Card>

      <Card title={t('tracking.rules.utmTitle')} titleAs="h2">
        <div className="tracking-stack">
          <p className="muted">{rules.saved ? t('tracking.rules.utmIntro') : t('tracking.rules.utmDefaults')}</p>
          {!rules.canEdit && <p className="muted">{t('tracking.rules.readOnly')}</p>}
          <div className="tracking-grid">
            <TextAreaField label={t('tracking.rules.sources')} help={t('tracking.rules.listHelp')} error={listError('sources')} rows={8} dir="ltr" readOnly={!rules.canEdit} value={sources} onChange={(event) => setSources(event.target.value)} />
            <TextAreaField label={t('tracking.rules.mediums')} help={t('tracking.rules.listHelp')} error={listError('mediums')} rows={8} dir="ltr" readOnly={!rules.canEdit} value={mediums} onChange={(event) => setMediums(event.target.value)} />
          </div>
          {rules.canEdit ? (
            <SegmentedControl
              label={t('tracking.rules.separator')}
              value={separator}
              onChange={setSeparator}
              options={[
                { value: '-', label: t('tracking.rules.separatorDash') },
                { value: '_', label: t('tracking.rules.separatorUnderscore') },
              ]}
            />
          ) : (
            <p>{t('tracking.rules.separatorIs', { separator: rules.separator === '-' ? t('tracking.rules.separatorDash') : t('tracking.rules.separatorUnderscore') })}</p>
          )}
          <p className="muted">{t('tracking.rules.lowerCase')}</p>
          {rules.canEdit && (
            <div className="tracking-inline">
              <Button variant="primary" loading={busy} onClick={() => void save()}>
                {t('tracking.rules.save')}
              </Button>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
