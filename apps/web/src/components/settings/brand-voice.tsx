'use client';

import { Button, Card, CheckboxField, DataGrid, Fieldset, type GridColumn, IconButton, SelectField, StatusChip, TabPanel, Tabs, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';

type Lang = 'en' | 'ar' | 'hi';
type Tone = { formality: 'formal' | 'neutral' | 'friendly'; emoji: boolean; sentenceLength: 'short' | 'medium' | 'long'; dialect?: 'msa' | 'gulf'; script?: 'devanagari' | 'hinglish' };
type Guide = { description: string; do: string[]; dont: string[]; examples: string[] };
type Banned = { text: string; match: 'exact' | 'pattern'; language: 'all' | Lang };
type Claims = { noAbsoluteClaims: boolean; totalPrices: boolean; proven: string[] };
type Sections = { guide: Guide | null; tone: Record<Lang, Tone> | null; banned: Banned[]; claims: Claims | null };
type Effective = { guide: Guide; tone: Record<Lang, Tone>; banned: Banned[]; claims: Claims };
type ScopeView = { voice: Sections | null; effective: Effective; catalogueCount: number };
export type BrandVoiceAnswer = {
  country: string;
  canEdit: boolean;
  canPreview: boolean;
  company: ScopeView | null;
  brands: (ScopeView & { id: string; name: string; defaultLanguage: Lang })[];
};
type Violation = { code: string; severity: 'block' | 'warn'; term: string };
type CatalogueItem = { name: string; description: string; price: string | null; currency: string | null; category: string; url: string; languages: string[] };
type Preview = { runId: string; original: { text: string; violations: Violation[] }; rewrite: { text: string; violations: Violation[]; notes: string[]; confidence: string } };

const LANGS: Lang[] = ['en', 'ar', 'hi'];
const lines = (text: string) => text.split('\n').map((line) => line.trim()).filter(Boolean);

type Draft = {
  inheritGuide: boolean;
  guide: { description: string; do: string; dont: string; examples: string };
  inheritTone: boolean;
  tone: Record<Lang, Tone>;
  banned: { text: string; language: Banned['language'] }[];
  inheritClaims: boolean;
  claims: { noAbsoluteClaims: boolean; totalPrices: boolean; proven: string };
};

function draftOf(view: ScopeView, isCompany: boolean): Draft {
  const own = view.voice;
  const guide = own?.guide ?? view.effective.guide;
  const claims = own?.claims ?? view.effective.claims;
  return {
    inheritGuide: !isCompany && !own?.guide,
    guide: { description: guide.description, do: guide.do.join('\n'), dont: guide.dont.join('\n'), examples: guide.examples.join('\n') },
    inheritTone: !isCompany && !own?.tone,
    tone: own?.tone ?? view.effective.tone,
    // A brand lists only its own banned words; the company's always apply too.
    banned: (own?.banned ?? []).map((item) => ({ text: item.text, language: item.language })),
    inheritClaims: !isCompany && !own?.claims,
    claims: { noAbsoluteClaims: claims.noAbsoluteClaims, totalPrices: claims.totalPrices, proven: claims.proven.join('\n') },
  };
}

function bodyOf(draft: Draft): Sections {
  return {
    guide: draft.inheritGuide ? null : { description: draft.guide.description, do: lines(draft.guide.do), dont: lines(draft.guide.dont), examples: lines(draft.guide.examples) },
    tone: draft.inheritTone ? null : draft.tone,
    banned: draft.banned.filter((item) => item.text.trim()).map((item) => ({ text: item.text.trim(), match: item.text.includes('*') ? 'pattern' : 'exact', language: item.language })),
    claims: draft.inheritClaims ? null : { noAbsoluteClaims: draft.claims.noAbsoluteClaims, totalPrices: draft.claims.totalPrices, proven: lines(draft.claims.proven) },
  };
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** The problems the checks found, as status chips (words, icon and colour). */
function Violations(props: { items: Violation[] }) {
  const { t } = useI18n();
  if (!props.items.length) return <StatusChip tone="success">{t('voice.check.clean')}</StatusChip>;
  return (
    <ul className="voice-violations">
      {props.items.map((item, index) => (
        <li key={`${item.code}-${index}`}>
          <StatusChip tone={item.severity === 'block' ? 'error' : 'warning'}>{t(item.severity === 'block' ? 'voice.check.block' : 'voice.check.warn')}</StatusChip>{' '}
          <span>{t(`voice.violation.${item.code.replace(/_/g, '-')}` as MessageKey, { term: item.term })}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Settings → Brand voice (M02-06): per brand (and the company default) the voice guide, tone per
 * language, banned words, claim rules and product catalogue, with a preview: the Content agent
 * rewrites a sample text in the voice and the checks show what breaks the rules.
 */
export function BrandVoice(props: { initial: BrandVoiceAnswer }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const [data, setData] = useState(props.initial);
  const scopes = [...(data.company ? [{ id: 'company', name: t('voice.companyDefault'), view: data.company }] : []), ...data.brands.map((brand) => ({ id: brand.id, name: brand.name, view: brand as ScopeView }))];
  const [selected, setSelected] = useState(scopes[0]?.id ?? '');
  const scope = scopes.find((item) => item.id === selected) ?? scopes[0];
  const isCompany = scope?.id === 'company';
  const [draft, setDraft] = useState<Draft | null>(scope ? draftOf(scope.view, isCompany) : null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<CatalogueItem[]>([]);
  const [problems, setProblems] = useState<string[]>([]);
  const [sample, setSample] = useState({ text: '', language: (LANGS.includes(locale as Lang) ? locale : 'en') as Lang, country: data.country, channel: 'sms', category: 'promotional' });
  const [checked, setChecked] = useState<Violation[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const readOnly = !data.canEdit;

  const loadCatalogue = useCallback(async (id: string) => {
    const result = await api<{ items: CatalogueItem[] }>(`/v1/brand-voice/${id}/catalogue`);
    setItems(result.ok ? result.data.items : []);
  }, []);

  useEffect(() => {
    if (scope) void loadCatalogue(scope.id);
  }, [scope?.id, loadCatalogue]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!scope || !draft) return <Card title={t('voice.title')}>{t('voice.noBrands')}</Card>;

  function select(id: string) {
    const next = scopes.find((item) => item.id === id)!;
    setSelected(id);
    setDraft(draftOf(next.view, id === 'company'));
    setErrors({});
    setProblems([]);
    setChecked(null);
    setPreview(null);
  }

  async function reload() {
    const result = await api<BrandVoiceAnswer>('/v1/brand-voice');
    if (result.ok) setData(result.data);
  }

  async function save() {
    setBusy(true);
    const result = await api(`/v1/brand-voice/${scope!.id}`, { method: 'PUT', body: bodyOf(draft!) });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setErrors({});
    toast.show({ tone: 'success', message: t('voice.saved') });
    await reload();
  }

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setProblems([]);
    const result = await api<{ imported: number }>(`/v1/brand-voice/${scope!.id}/catalogue`, { method: 'POST', body: { fileName: file.name, content: await readBase64(file) } });
    setBusy(false);
    if (!result.ok) {
      const found = (result.problem.details?.problems as { row: number; field: string; code: string }[] | undefined) ?? [];
      setProblems(found.map((item) => t('voice.catalogue.problem', { row: item.row, field: t(`voice.catalogue.field.${item.field}` as MessageKey), problem: t(`voice.catalogue.code.${item.code.replace(/_/g, '-')}` as MessageKey) })));
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('voice.catalogue.imported', { count: result.data.imported }) });
    await Promise.all([loadCatalogue(scope!.id), reload()]);
  }

  async function clearCatalogue() {
    const result = await api(`/v1/brand-voice/${scope!.id}/catalogue`, { method: 'DELETE' });
    if (result.ok) {
      toast.show({ tone: 'success', message: t('voice.catalogue.cleared') });
      await Promise.all([loadCatalogue(scope!.id), reload()]);
    }
  }

  async function check(withAi: boolean) {
    if (!sample.text.trim()) {
      setErrors({ text: t('voice.preview.textRequired') });
      return;
    }
    setErrors({});
    setPreviewing(withAi);
    setChecked(null);
    setPreview(null);
    const result = withAi
      ? await api<Preview>(`/v1/brand-voice/${scope!.id}/preview`, { method: 'POST', body: sample })
      : await api<{ violations: Violation[] }>(`/v1/brand-voice/${scope!.id}/check`, { method: 'POST', body: sample });
    setPreviewing(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (withAi) setPreview(result.data as Preview);
    else setChecked((result.data as { violations: Violation[] }).violations);
  }

  const setTone = (language: Lang, change: Partial<Tone>) => setDraft({ ...draft, tone: { ...draft.tone, [language]: { ...draft.tone[language], ...change } } });
  const inheritBox = (key: 'inheritGuide' | 'inheritTone' | 'inheritClaims') =>
    isCompany ? null : <CheckboxField label={t('voice.inherit')} checked={draft[key]} disabled={readOnly} onChange={(event) => setDraft({ ...draft, [key]: event.target.checked })} />;
  const languageOptions = LANGS.map((language) => ({ value: language, label: t(`voice.language.${language}` as MessageKey) }));
  const catalogueColumns: GridColumn<CatalogueItem>[] = [
    { id: 'name', header: t('voice.catalogue.field.name'), value: (row) => row.name, mobile: 'title' },
    { id: 'price', header: t('voice.catalogue.field.price'), value: (row) => row.price ?? '', render: (row) => (row.price ? <span className="num ltr">{`${row.currency} ${row.price}`}</span> : '–'), align: 'end', mobile: 'subtitle' },
    { id: 'category', header: t('voice.catalogue.field.category'), value: (row) => row.category, mobile: true },
    { id: 'languages', header: t('voice.catalogue.field.languages'), value: (row) => row.languages.join(', '), render: (row) => (row.languages.length ? row.languages.map((language) => t(`voice.language.${language}` as MessageKey)).join(', ') : t('voice.catalogue.allLanguages')) },
  ];

  return (
    <div className="settings-stack voice-page">
      <p className="muted settings-note">{readOnly ? t('voice.readOnly') : t('voice.intro')}</p>
      <Tabs id="voice-scope" label={t('voice.scopes')} items={scopes.map((item) => ({ id: item.id, label: item.name }))} selected={scope.id} onSelect={select} />
      <TabPanel tabsId="voice-scope" id={scope.id} selected>
        <div className="settings-stack">
          {!isCompany && <p className="muted settings-note">{t('voice.brandNote')}</p>}
          <Card title={t('voice.guide.title')} icon="ai">
            {inheritBox('inheritGuide')}
            <div className="voice-grid">
              <TextAreaField dir="auto" label={t('voice.guide.description')} help={t('voice.guide.descriptionHelp')} rows={3} value={draft.guide.description} readOnly={readOnly || draft.inheritGuide} error={errors['guide.description']} onChange={(event) => setDraft({ ...draft, guide: { ...draft.guide, description: event.target.value } })} />
              <TextAreaField dir="auto" label={t('voice.guide.examples')} help={t('voice.onePerLine')} rows={3} value={draft.guide.examples} readOnly={readOnly || draft.inheritGuide} error={errors['guide.examples']} onChange={(event) => setDraft({ ...draft, guide: { ...draft.guide, examples: event.target.value } })} />
              <TextAreaField dir="auto" label={t('voice.guide.do')} help={t('voice.onePerLine')} rows={4} value={draft.guide.do} readOnly={readOnly || draft.inheritGuide} error={errors['guide.do']} onChange={(event) => setDraft({ ...draft, guide: { ...draft.guide, do: event.target.value } })} />
              <TextAreaField dir="auto" label={t('voice.guide.dont')} help={t('voice.onePerLine')} rows={4} value={draft.guide.dont} readOnly={readOnly || draft.inheritGuide} error={errors['guide.dont']} onChange={(event) => setDraft({ ...draft, guide: { ...draft.guide, dont: event.target.value } })} />
            </div>
          </Card>

          <Card title={t('voice.tone.title')} icon="settings">
            {inheritBox('inheritTone')}
            <div className="voice-tones">
              {LANGS.map((language) => (
                <Fieldset key={language} legend={t(`voice.language.${language}` as MessageKey)}>
                  <SelectField label={t('voice.tone.formality')} value={draft.tone[language].formality} disabled={readOnly || draft.inheritTone} error={errors[`tone.${language}`]} options={(['formal', 'neutral', 'friendly'] as const).map((value) => ({ value, label: t(`voice.tone.formality.${value}` as MessageKey) }))} onChange={(event) => setTone(language, { formality: event.target.value as Tone['formality'] })} />
                  <SelectField label={t('voice.tone.sentences')} value={draft.tone[language].sentenceLength} disabled={readOnly || draft.inheritTone} options={(['short', 'medium', 'long'] as const).map((value) => ({ value, label: t(`voice.tone.sentences.${value}` as MessageKey) }))} onChange={(event) => setTone(language, { sentenceLength: event.target.value as Tone['sentenceLength'] })} />
                  {language === 'ar' && <SelectField label={t('voice.tone.dialect')} value={draft.tone.ar.dialect ?? 'msa'} disabled={readOnly || draft.inheritTone} options={[{ value: 'msa', label: t('voice.tone.dialect.msa') }, { value: 'gulf', label: t('voice.tone.dialect.gulf') }]} onChange={(event) => setTone('ar', { dialect: event.target.value as Tone['dialect'] })} />}
                  {language === 'hi' && <SelectField label={t('voice.tone.script')} value={draft.tone.hi.script ?? 'devanagari'} disabled={readOnly || draft.inheritTone} options={[{ value: 'devanagari', label: t('voice.tone.script.devanagari') }, { value: 'hinglish', label: t('voice.tone.script.hinglish') }]} onChange={(event) => setTone('hi', { script: event.target.value as Tone['script'] })} />}
                  <CheckboxField label={t('voice.tone.emoji')} checked={draft.tone[language].emoji} disabled={readOnly || draft.inheritTone} onChange={(event) => setTone(language, { emoji: event.target.checked })} />
                </Fieldset>
              ))}
            </div>
          </Card>

          <Card title={t('voice.banned.title')} icon="warning">
            <p className="muted settings-note">{isCompany ? t('voice.banned.help') : t('voice.banned.brandHelp', { words: scope.view.effective.banned.filter((item) => !draft.banned.some((own) => own.text === item.text)).map((item) => item.text).join(', ') || '–' })}</p>
            <div className="voice-banned">
              {draft.banned.map((item, index) => (
                <div className="voice-banned-row" key={index}>
                  <TextField dir="auto" label={t('voice.banned.word')} value={item.text} readOnly={readOnly} error={errors[`banned[${index}]`]} onChange={(event) => setDraft({ ...draft, banned: draft.banned.map((row, at) => (at === index ? { ...row, text: event.target.value } : row)) })} />
                  <SelectField label={t('voice.banned.language')} value={item.language} disabled={readOnly} options={[{ value: 'all', label: t('voice.language.all') }, ...languageOptions]} onChange={(event) => setDraft({ ...draft, banned: draft.banned.map((row, at) => (at === index ? { ...row, language: event.target.value as Banned['language'] } : row)) })} />
                  {!readOnly && <IconButton icon="delete" label={t('voice.banned.remove', { word: item.text || '–' })} onClick={() => setDraft({ ...draft, banned: draft.banned.filter((_, at) => at !== index) })} />}
                </div>
              ))}
            </div>
            {!readOnly && (
              <Button icon="add" onClick={() => setDraft({ ...draft, banned: [...draft.banned, { text: '', language: 'all' }] })}>
                {t('voice.banned.add')}
              </Button>
            )}
          </Card>

          <Card title={t('voice.claims.title')} icon="check">
            {inheritBox('inheritClaims')}
            <CheckboxField label={t('voice.claims.absolute')} checked={draft.claims.noAbsoluteClaims} disabled={readOnly || draft.inheritClaims} onChange={(event) => setDraft({ ...draft, claims: { ...draft.claims, noAbsoluteClaims: event.target.checked } })} />
            <CheckboxField label={t('voice.claims.total')} checked={draft.claims.totalPrices} disabled={readOnly || draft.inheritClaims} onChange={(event) => setDraft({ ...draft, claims: { ...draft.claims, totalPrices: event.target.checked } })} />
            <TextAreaField dir="auto" label={t('voice.claims.proven')} help={t('voice.claims.provenHelp')} rows={3} value={draft.claims.proven} readOnly={readOnly || draft.inheritClaims} error={errors['claims.proven']} onChange={(event) => setDraft({ ...draft, claims: { ...draft.claims, proven: event.target.value } })} />
            <p className="muted settings-note">{t('voice.claims.currencyNote')}</p>
          </Card>

          {!readOnly && (
            <div className="settings-actions">
              <Button variant="primary" icon="check" loading={busy} onClick={() => void save()}>
                {t('voice.save')}
              </Button>
            </div>
          )}

          <Card title={t('voice.catalogue.title', { count: scope.view.catalogueCount })} icon="reports">
            <p className="muted settings-note">{t('voice.catalogue.help')}</p>
            {!readOnly && (
              <div className="voice-upload">
                <label className="voice-drop">
                  <span className="voice-drop-title">{busy ? t('voice.catalogue.reading') : t('voice.catalogue.choose')}</span>
                  <span className="muted small">{t('voice.catalogue.limits')}</span>
                  <input type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(event) => void upload(event.target.files?.[0])} />
                </label>
                {items.length > 0 && (
                  <Button icon="delete" onClick={() => void clearCatalogue()}>
                    {t('voice.catalogue.clear')}
                  </Button>
                )}
              </div>
            )}
            {problems.length > 0 && (
              <div role="alert" className="voice-problems">
                <StatusChip tone="error">{t('voice.catalogue.notImported')}</StatusChip>
                <ul>
                  {problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              </div>
            )}
            {items.length ? <DataGrid label={t('voice.catalogue.list')} columns={catalogueColumns} rows={items} rowKey={(row) => `${row.name}-${row.price}-${row.url}`} rowLabel={(row) => row.name} /> : <p className="muted settings-note">{t('voice.catalogue.empty')}</p>}
          </Card>

          <Card title={t('voice.preview.title')} icon="ai">
            <p className="muted settings-note">{t('voice.preview.help')}</p>
            <TextAreaField dir="auto" label={t('voice.preview.text')} rows={4} value={sample.text} error={errors.text} onChange={(event) => setSample({ ...sample, text: event.target.value })} />
            <div className="voice-preview-options">
              <SelectField label={t('voice.preview.language')} value={sample.language} options={languageOptions} onChange={(event) => setSample({ ...sample, language: event.target.value as Lang })} />
              <SelectField label={t('voice.preview.country')} value={sample.country} options={[{ value: 'IN', label: t('voice.country.IN') }, { value: 'AE', label: t('voice.country.AE') }]} onChange={(event) => setSample({ ...sample, country: event.target.value })} />
              <SelectField label={t('voice.preview.channel')} value={sample.channel} options={['sms', 'whatsapp', 'email', 'social', 'ads'].map((value) => ({ value, label: t(`voice.channel.${value}` as MessageKey) }))} onChange={(event) => setSample({ ...sample, channel: event.target.value })} />
              <SelectField label={t('voice.preview.category')} value={sample.category} options={['promotional', 'transactional', 'service'].map((value) => ({ value, label: t(`voice.category.${value}` as MessageKey) }))} onChange={(event) => setSample({ ...sample, category: event.target.value })} />
            </div>
            <div className="settings-actions">
              <Button icon="check" onClick={() => void check(false)}>
                {t('voice.preview.check')}
              </Button>
              {data.canPreview && (
                <Button variant="primary" icon="ai" loading={previewing} onClick={() => void check(true)}>
                  {t('voice.preview.rewrite')}
                </Button>
              )}
            </div>
            {checked && (
              <div className="voice-result">
                <h3>{t('voice.preview.yourText')}</h3>
                <Violations items={checked} />
              </div>
            )}
            {preview && (
              <div className="voice-result voice-result-pair">
                <div>
                  <h3>{t('voice.preview.yourText')}</h3>
                  <Violations items={preview.original.violations} />
                </div>
                <div>
                  <h3>{t('voice.preview.inVoice')}</h3>
                  <AiChip
                    title={t('voice.preview.chipTitle')}
                    confidence={preview.rewrite.confidence}
                    reasons={preview.rewrite.notes}
                    labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why'), dismiss: t('copilot.chip.dismiss') }}
                    onDismiss={() => setPreview(null)}
                  >
                    <bdi className="voice-rewrite" dir="auto">
                      {preview.rewrite.text}
                    </bdi>
                  </AiChip>
                  <Violations items={preview.rewrite.violations} />
                </div>
              </div>
            )}
          </Card>
        </div>
      </TabPanel>
    </div>
  );
}
