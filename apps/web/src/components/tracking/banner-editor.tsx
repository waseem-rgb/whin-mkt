'use client';

import { Button, Card, CheckboxField, SelectField, StatusChip, TabPanel, Tabs, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { BannerTexts } from '@/lib/site-script';
import { BANNER_LANGUAGES, BANNER_LIMITS, BANNER_TEXT_KEYS, type BannerAnswer, type BannerColours, type BannerLanguage } from '@/lib/tracking';

const LONG: (keyof BannerTexts)[] = ['body', 'necessaryText', 'analyticsText', 'marketingText'];

/**
 * M11-02: the cookie banner of one brand: on or off, its languages (the country pack's words to
 * start), the words per language, the privacy notice link and where it shows, with a live preview
 * in the brand kit's colours (right to left in Arabic). Saving new words raises the version, so
 * visitors who chose before are asked again (WD-134). notices:manage changes; others read.
 */
export function BannerEditor(props: { initial: BannerAnswer; timeZone: string; onSaved?: (answer: BannerAnswer) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [answer, setAnswer] = useState(props.initial);
  const [draft, setDraft] = useState(() => ({ ...props.initial.banner, texts: { ...props.initial.banner.texts } }));
  const [language, setLanguage] = useState<BannerLanguage>(props.initial.banner.defaultLanguage);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const readOnly = !answer.canEdit;
  const languageName = (code: BannerLanguage) => t(`tracking.language.${code}` as MessageKey);
  const textsOf = (code: BannerLanguage): BannerTexts => draft.texts[code] ?? answer.defaults[code];

  function toggleLanguage(code: BannerLanguage, on: boolean) {
    const languages = on ? BANNER_LANGUAGES.filter((item) => item === code || draft.languages.includes(item)) : draft.languages.filter((item) => item !== code);
    if (!languages.length) return;
    const texts = { ...draft.texts };
    if (on && !texts[code]) texts[code] = answer.defaults[code];
    setDraft({ ...draft, languages, texts, defaultLanguage: languages.includes(draft.defaultLanguage) ? draft.defaultLanguage : languages[0]! });
    if (!languages.includes(language)) setLanguage(languages[0]!);
    else if (on) setLanguage(code);
  }

  function setText(key: keyof BannerTexts, value: string) {
    setDraft({ ...draft, texts: { ...draft.texts, [language]: { ...textsOf(language), [key]: value } } });
  }

  async function save() {
    setBusy(true);
    setProblem(null);
    const texts = Object.fromEntries(draft.languages.map((code) => [code, textsOf(code)]));
    const result = await api<BannerAnswer>(`/v1/tracking/banners/${answer.brand.id}`, {
      method: 'PUT',
      body: { status: draft.status, languages: draft.languages, defaultLanguage: draft.defaultLanguage, texts, policyUrl: draft.policyUrl ?? '', position: draft.position },
    });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      const textProblem = result.problem.fields.find((field) => field.field.startsWith('texts.'));
      if (textProblem) setLanguage(textProblem.field.split('.')[1] as BannerLanguage);
      return;
    }
    const raised = result.data.banner.version !== answer.banner.version && answer.banner.saved;
    setAnswer(result.data);
    setDraft({ ...result.data.banner, texts: { ...result.data.banner.texts } });
    toast.show({ tone: 'success', message: raised ? t('tracking.banner.savedNewVersion', { version: result.data.banner.version }) : t('tracking.banner.saved') });
    props.onSaved?.(result.data);
  }

  const words = textsOf(language);
  return (
    <Card title={t('tracking.banner.title', { brand: answer.brand.name })} titleAs="h2">
      <div className="tracking-stack">
        <p className="muted">{t('tracking.banner.intro')}</p>
        <div className="tracking-inline">
          <StatusChip tone={answer.banner.status === 'on' ? 'success' : 'neutral'}>{t(`tracking.banner.status.${answer.banner.status}` as MessageKey)}</StatusChip>
          {answer.banner.saved && <span className="muted">{t('tracking.banner.version', { version: answer.banner.version })}</span>}
          {answer.banner.updatedAt && <span className="muted">{t('tracking.banner.updated', { at: formatDateTime(t, answer.banner.updatedAt, props.timeZone) })}</span>}
        </div>
        {answer.banner.saved && (
          <p className="muted">
            {t('tracking.banner.choices30', { accept: answer.choices30.acceptAll, reject: answer.choices30.rejectAll, custom: answer.choices30.custom, withdraw: answer.choices30.withdraw })}
          </p>
        )}
        {readOnly && <p className="muted">{t('tracking.banner.readOnly')}</p>}
      </div>

      <div className="tracking-banner-layout">
        <div className="tracking-stack">
          <CheckboxField label={t('tracking.banner.on')} checked={draft.status === 'on'} disabled={readOnly} onChange={(event) => setDraft({ ...draft, status: event.target.checked ? 'on' : 'off' })} />
          <fieldset className="tracking-fieldset">
            <legend>{t('tracking.banner.languages')}</legend>
            <div className="tracking-inline">
              {BANNER_LANGUAGES.map((code) => (
                <CheckboxField key={code} label={languageName(code)} checked={draft.languages.includes(code)} disabled={readOnly || (draft.languages.length === 1 && draft.languages.includes(code))} onChange={(event) => toggleLanguage(code, event.target.checked)} />
              ))}
            </div>
            {errors.languages && <p className="field-error">{errors.languages}</p>}
          </fieldset>
          <div className="tracking-grid">
            <SelectField
              label={t('tracking.banner.defaultLanguage')}
              help={t('tracking.banner.defaultLanguageHelp')}
              error={errors.defaultLanguage}
              value={draft.defaultLanguage}
              disabled={readOnly}
              options={draft.languages.map((code) => ({ value: code, label: languageName(code) }))}
              onChange={(event) => setDraft({ ...draft, defaultLanguage: event.target.value as BannerLanguage })}
            />
            <SelectField
              label={t('tracking.banner.position')}
              error={errors.position}
              value={draft.position}
              disabled={readOnly}
              options={[
                { value: 'bottom', label: t('tracking.banner.position.bottom') },
                { value: 'center', label: t('tracking.banner.position.center') },
              ]}
              onChange={(event) => setDraft({ ...draft, position: event.target.value as 'bottom' | 'center' })}
            />
          </div>
          <TextField label={t('tracking.banner.policyUrl')} help={t('tracking.banner.policyUrlHelp')} error={errors.policyUrl} dir="ltr" readOnly={readOnly} value={draft.policyUrl ?? ''} onChange={(event) => setDraft({ ...draft, policyUrl: event.target.value })} />

          <Tabs id="banner-words" label={t('tracking.banner.words')} items={draft.languages.map((code) => ({ id: code, label: languageName(code) }))} selected={language} onSelect={(id) => setLanguage(id as BannerLanguage)} />
          {draft.languages.map((code) => (
            <TabPanel key={code} tabsId="banner-words" id={code} selected={language === code}>
              <div className="tracking-stack" dir={code === 'ar' ? 'rtl' : 'ltr'} lang={code}>
                {BANNER_TEXT_KEYS.map((key) => {
                  const common = {
                    key,
                    label: t(`tracking.banner.text.${key}` as MessageKey),
                    required: true,
                    readOnly,
                    maxLength: BANNER_LIMITS[key],
                    error: errors[`texts.${code}.${key}`],
                    value: textsOf(code)[key],
                  };
                  return LONG.includes(key) ? (
                    <TextAreaField {...common} rows={key === 'body' ? 4 : 2} onChange={(event) => setText(key, event.target.value)} />
                  ) : (
                    <TextField {...common} onChange={(event) => setText(key, event.target.value)} />
                  );
                })}
              </div>
            </TabPanel>
          ))}
          <p className="muted">{t('tracking.banner.versionNote')}</p>
          {!readOnly && (
            <div className="tracking-inline">
              <Button variant="primary" loading={busy} onClick={() => void save()}>
                {t('tracking.banner.save')}
              </Button>
            </div>
          )}
        </div>
        <BannerPreview texts={words} language={language} colours={answer.colours} position={draft.position} policyUrl={draft.policyUrl} />
      </div>
    </Card>
  );
}

/** The banner as visitors see it (the site script draws the same thing), in the brand kit's colours. */
export function BannerPreview(props: { texts: BannerTexts; language: BannerLanguage; colours: BannerColours; position: 'bottom' | 'center'; policyUrl: string | null }) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const { texts, colours } = props;
  const strong = { background: colours.primary, color: colours.buttonText, borderColor: colours.primary };
  const plain = { background: 'transparent', color: colours.text, borderColor: colours.text };
  return (
    <section className="tracking-preview" aria-label={t('tracking.banner.preview')}>
      <p className="muted">{t('tracking.banner.previewHelp')}</p>
      <div className={`tracking-preview-frame tracking-preview-${props.position}`}>
        <div className="tracking-preview-box" style={{ background: colours.background, color: colours.text }} dir={props.language === 'ar' ? 'rtl' : 'ltr'} lang={props.language} data-testid="banner-preview">
          <h3>{texts.title}</h3>
          <p>{texts.body}</p>
          {props.policyUrl && (
            <p>
              <span className="tracking-preview-link" style={{ color: colours.primary }}>
                {texts.policyLink}
              </span>
            </p>
          )}
          {open && (
            <ul className="tracking-preview-choices">
              {(['necessary', 'analytics', 'marketing'] as const).map((category) => (
                <li key={category}>
                  <input type="checkbox" aria-label={texts[category]} checked={category === 'necessary'} disabled={category === 'necessary'} readOnly />
                  <span>
                    <strong>{texts[category]}</strong>
                    <span>{texts[`${category}Text`]}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="tracking-preview-actions">
            <button type="button" className="tracking-preview-button" style={strong}>
              {texts.rejectAll}
            </button>
            <button type="button" className="tracking-preview-button" style={strong}>
              {texts.acceptAll}
            </button>
            {open ? (
              <button type="button" className="tracking-preview-button" style={plain} onClick={() => setOpen(false)}>
                {texts.save}
              </button>
            ) : (
              <button type="button" className="tracking-preview-button" style={plain} onClick={() => setOpen(true)}>
                {texts.customise}
              </button>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
