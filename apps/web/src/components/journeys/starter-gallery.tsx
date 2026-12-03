'use client';

import { Button, Card, Modal, PageHeader, SelectField, StatusChip, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { directionOf, LANGUAGE_NAMES, LOCALES, type Locale } from '@/i18n/locale-basics';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { JourneyDetail, JourneyOptions, Starter, StarterList } from '@/lib/journeys';
import { nodeLabel, triggerLabel } from './journey-text';

/**
 * M09-06: starter journeys of the company's country pack (India, UAE). Each card says what it does,
 * its steps, how many are marketing (need consent) or service messages, the season and send time
 * (inside the pack's allowed hours), what is left to fill and what to expect. "Use this starter"
 * makes a draft (never live). The post-purchase starter needs the WHIN-Finance link.
 */
export function StarterGallery(props: { starters: StarterList; options: JourneyOptions; timeZone: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const [picked, setPicked] = useState<Starter | null>(null);
  const [brandId, setBrandId] = useState(props.options.brands[0]?.id ?? '');
  const [language, setLanguage] = useState<Locale>(locale);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const canCreate = props.starters.canCreate && props.options.brands.length > 0;
  const country = t(`journeys.starters.country.${props.starters.country}` as MessageKey);

  async function create() {
    if (!picked) return;
    setBusy(true);
    setProblem(null);
    const result = await api<JourneyDetail>(`/v1/journeys/starters/${picked.key}`, { method: 'POST', body: { brandId, language } });
    setBusy(false);
    if (!result.ok) return setProblem(result.problem);
    toast.show({ tone: 'success', message: t('journeys.starters.createdToast') });
    router.push(`/journeys/${result.data.id}`);
  }

  return (
    <>
      <PageHeader title={t('journeys.starters.title')} subtitle={t('journeys.starters.subtitle', { country })} breadcrumbs={[{ label: t('journeys.title'), href: '/journeys' }, { label: t('journeys.starters.title') }]} linkAs={Link} count={props.starters.items.length} />
      {!props.starters.canCreate && <p className="muted">{t('journeys.starters.noEdit')}</p>}
      <div className="starter-grid">
        {props.starters.items.map((starter) => (
          <Card key={starter.key} title={starter.name}>
            <div className="journey-stack">
              <p>{starter.summary}</p>
              <div className="starter-chips">
                <StatusChip tone="neutral">{triggerLabel(t, starter.trigger)}</StatusChip>
                <StatusChip tone="neutral">{t('journeys.starters.steps', { n: starter.steps.length })}</StatusChip>
                {starter.marketing > 0 && <StatusChip tone="info">{t('journeys.starters.marketing', { n: starter.marketing })}</StatusChip>}
                {starter.service > 0 && <StatusChip tone="success">{t('journeys.starters.service', { n: starter.service })}</StatusChip>}
              </div>
              <p className="muted starter-steps">{starter.steps.map((step) => nodeLabel(t, step.type)).join(directionOf(locale) === 'rtl' ? ' ← ' : ' → ')}</p>
              {starter.season && (
                <p>
                  {t('journeys.starters.season', { name: starter.season.name, date: formatDate(t, `${starter.season.startsOn}T12:00:00Z`, props.timeZone) })}
                  {starter.season.approximate && ` ${t('journeys.starters.approximate')}`}
                </p>
              )}
              {starter.sendTime && <p>{t('journeys.starters.sendTime', { time: starter.sendTime.time, window: starter.sendTime.window })}</p>}
              <div>
                <strong>{t('journeys.starters.fill')}</strong>
                <ul className="journey-problems">
                  {starter.fill.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
              <p className="muted">
                <strong>{t('journeys.starters.expected')}</strong> {starter.expected}
              </p>
              {!starter.available && <p className="journey-error">{t('journeys.starters.needsFinance')}</p>}
              {canCreate && (
                <div>
                  <Button variant="primary" disabled={!starter.available} onClick={() => setPicked(starter)}>
                    {t('journeys.starters.use')}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        ))}
      </div>
      <Modal
        open={picked !== null}
        onClose={() => setPicked(null)}
        title={t('journeys.starters.modalTitle', { name: picked?.name ?? '' })}
        footer={
          <>
            <Button onClick={() => setPicked(null)}>{t('journeys.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void create()}>
              {t('journeys.starters.create')}
            </Button>
          </>
        }
      >
        <div className="journey-stack">
          <SelectField label={t('journeys.field.brand')} required value={brandId} error={errors.brandId} options={props.options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
          <SelectField label={t('journeys.starters.language')} value={language} options={LOCALES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))} onChange={(event) => setLanguage(event.target.value as Locale)} />
          <p className="muted">{t('journeys.starters.draftNote')}</p>
          {problem && !problem.fields.length && <p className="journey-error">{problem.message}</p>}
        </div>
      </Modal>
    </>
  );
}
