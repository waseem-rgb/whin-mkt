'use client';

import { Button, Card, CheckboxField, EmptyState, HistoryList, Modal, PageHeader, SelectField, StatusChip, Tabs, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AssetGrid, AssetTile, ColourField, ContrastRow } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type CSSProperties, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import {
  type Asset,
  type BrandKit,
  type BrandKitRendering,
  type BrandKitView,
  changeLabel,
  COLOUR_KEYS,
  CONTRAST_TONE,
  type ContrastPair,
  contrastChecks,
  type Footer,
  FOOTER_FIELDS,
  fileUrl,
  type KitVersion,
  type Lang,
  LANGS,
  levelKey,
  LOGO_SLOTS,
  type LogoSlot,
  normaliseHex,
  pairKey,
  UNSUBSCRIBE_PLACEHOLDER,
} from '@/lib/content';
import { ContentNav } from './content-nav';

const EMPTY_FOOTER: Footer = { senderName: '', address: '', registration: '', unsubscribeLine: '', legal: '' };

/** The kit as typed: colours may be half-typed, footers may be empty (left out when saved). */
function bodyOf(kit: BrandKit): BrandKit {
  const footers: BrandKit['footers'] = {};
  for (const lang of LANGS) {
    const footer = kit.footers[lang];
    if (footer && Object.values(footer).some((value) => value.trim())) footers[lang] = footer;
  }
  return { ...kit, footers };
}

/** The footer as the preview shows it: the language's own, else the brand's main language's. */
function previewFooter(kit: BrandKit, lang: Lang, fallback: Lang): { footer: Footer; lang: Lang } | null {
  const has = (footer: Footer | undefined) => footer && Object.values(footer).some((value) => value.trim());
  if (has(kit.footers[lang])) return { footer: kit.footers[lang]!, lang };
  if (has(kit.footers[fallback])) return { footer: kit.footers[fallback]!, lang: fallback };
  return null;
}

/**
 * M05-01: one brand's kit — logos from the asset library, colours with a WCAG contrast check
 * (failing pairs need "keep anyway" with a reason), fonts from the allowed list, the brand voice
 * (linked), email footer and legal text per language, a live preview card and the version history.
 */
export function BrandKitEditor(props: { view: BrandKitView; versions: KitVersion[]; timeZone: string }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const v = props.view;
  const [kit, setKit] = useState<BrandKit>(() => {
    const footers: BrandKit['footers'] = {};
    for (const lang of LANGS) footers[lang] = v.kit.footers[lang] ?? { ...EMPTY_FOOTER };
    return { ...v.kit, footers };
  });
  const [logos, setLogos] = useState(v.logos);
  const [keep, setKeep] = useState<Partial<Record<ContrastPair, { on: boolean; reason: string }>>>(() => {
    const kept: Partial<Record<ContrastPair, { on: boolean; reason: string }>> = {};
    for (const check of v.contrast) if (check.keptReason) kept[check.pair] = { on: true, reason: check.keptReason };
    return kept;
  });
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [footerLang, setFooterLang] = useState<Lang>(v.brand.defaultLanguage);
  const [previewLang, setPreviewLang] = useState<Lang>((LANGS as string[]).includes(locale) ? (locale as Lang) : 'en');
  const [picking, setPicking] = useState<LogoSlot | null>(null);
  const [render, setRender] = useState<BrandKitRendering | null>(null);
  const [restoring, setRestoring] = useState<KitVersion | null>(null);
  const readOnly = !v.canEdit;

  useEffect(() => {
    void api<BrandKitRendering>(`/v1/brand-kits/${v.brand.id}/render?language=${previewLang}`).then((result) => setRender(result.ok ? result.data : null));
  }, [v.brand.id, previewLang, v.version]);

  const coloursValid = COLOUR_KEYS.every((key) => normaliseHex(kit.colours[key]));
  const checks = coloursValid ? contrastChecks(kit.colours) : [];
  const failing = checks.filter((check) => check.level === 'fail');
  const setColour = (key: (typeof COLOUR_KEYS)[number], value: string) => setKit({ ...kit, colours: { ...kit.colours, [key]: value } });
  const setFooter = (lang: Lang, field: (typeof FOOTER_FIELDS)[number], value: string) => setKit({ ...kit, footers: { ...kit.footers, [lang]: { ...(kit.footers[lang] ?? EMPTY_FOOTER), [field]: value } } });
  const fontOptions = v.fonts.map((font) => ({ value: font.key, label: `${font.key === 'system' ? t('content.font.system') : font.family} · ${t(font.kind === 'google' ? 'content.font.google' : 'content.font.webSafe')}` }));
  const fontOf = (key: string) => v.fonts.find((font) => font.key === key) ?? v.fonts[0]!;

  async function save() {
    const missing = failing.filter((check) => !keep[check.pair]?.on);
    if (missing.length) {
      setProblem(t('content.contrast.keepNeeded'));
      return;
    }
    setBusy(true);
    setProblem(null);
    const result = await api<BrandKitView>(`/v1/brand-kits/${v.brand.id}`, {
      method: 'PUT',
      body: { kit: bodyOf(kit), contrastKeep: failing.map((check) => ({ pair: check.pair, reason: keep[check.pair]?.reason ?? '' })), note: note.trim() },
    });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setErrors(fields);
      setProblem(result.problem.message);
      return;
    }
    setErrors({});
    setNote('');
    toast.show({ tone: 'success', message: t('content.kit.saved', { n: result.data.version }) });
    router.refresh();
  }

  async function restore(version: KitVersion) {
    setBusy(true);
    const result = await api<BrandKitView>(`/v1/brand-kits/${v.brand.id}/versions/${version.version}/restore`, { method: 'POST' });
    setBusy(false);
    setRestoring(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('content.kit.restored', { from: version.version, n: result.data.version }) });
    router.refresh();
  }

  const footerErrors = (lang: Lang) => {
    return FOOTER_FIELDS.some((field) => Boolean(errors[`footers.${lang}.${field}`]));
  };
  const shown = previewFooter(kit, previewLang, v.brand.defaultLanguage);
  const previewStyle = {
    '--kit-primary': normaliseHex(kit.colours.primary) ?? undefined,
    '--kit-secondary': normaliseHex(kit.colours.secondary) ?? undefined,
    '--kit-accent': normaliseHex(kit.colours.accent) ?? undefined,
    '--kit-text': normaliseHex(kit.colours.text) ?? undefined,
    '--kit-background': normaliseHex(kit.colours.background) ?? undefined,
    '--kit-button-text': normaliseHex(kit.colours.buttonText) ?? undefined,
    '--kit-heading-font': fontOf(kit.fonts.heading).stack,
    '--kit-body-font': fontOf(kit.fonts.body).stack,
  } as CSSProperties;

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('content.kit.title', { brand: v.brand.name })}
        breadcrumbs={[{ label: t('content.kits.title'), href: '/content/brand-kit' }, { label: v.brand.name }]}
        subtitle={v.version === 0 ? t('content.kits.notSet') : t('content.kits.version', { n: v.version, date: v.savedAt ? formatDateTime(t, v.savedAt, props.timeZone) : '', name: v.savedBy ?? '' })}
        actions={
          !readOnly && (
            <Button variant="primary" icon="save" loading={busy} onClick={() => void save()}>
              {t('content.kit.save')}
            </Button>
          )
        }
      />
      <ContentNav />
      {readOnly && <p className="content-muted content-note">{t('content.kit.readOnly')}</p>}
      {problem && (
        <p className="field-error content-note" role="alert">
          {problem}
        </p>
      )}
      <div className="content-kit">
        <div className="content-kit-main">
          <Card title={t('content.kit.logos')} icon="attach">
            <ul className="content-logos">
              {LOGO_SLOTS.map((slot) => {
                const logo = logos[slot];
                // M05 system test: a company-wide logo set by the company (an Agency member cannot see it) is kept as it is.
                const hidden = !logo && Boolean(kit.logos[slot]);
                return (
                  <li key={slot} className={`content-logo content-logo-${slot}`}>
                    <span className="content-logo-label">{t(`content.logo.${slot}` as MessageKey)}</span>
                    <span className="content-logo-frame">{logo ? <img src={fileUrl(logo.url)} alt={logo.name} /> : <span className="content-muted">{t(hidden ? 'content.logo.companyWide' : 'content.logo.none')}</span>}</span>
                    {errors[`logos.${slot}`] && (
                      <span className="field-error" role="alert">
                        {errors[`logos.${slot}`]}
                      </span>
                    )}
                    {!readOnly && (
                      <span className="content-actions">
                        <Button size="sm" onClick={() => setPicking(slot)}>
                          {t(logo ? 'content.logo.change' : 'content.logo.pick')}
                        </Button>
                        {(logo || hidden) && (
                          <Button
                            size="sm"
                            variant="tertiary"
                            onClick={() => {
                              setLogos({ ...logos, [slot]: null });
                              setKit({ ...kit, logos: { ...kit.logos, [slot]: null } });
                            }}
                          >
                            {t('content.logo.remove')}
                          </Button>
                        )}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title={t('content.kit.colours')}>
            <div className="content-grid">
              {COLOUR_KEYS.map((key) => (
                <ColourField
                  key={key}
                  label={t(`content.colour.${key}` as MessageKey)}
                  pickerLabel={t('content.colour.pick', { name: t(`content.colour.${key}` as MessageKey) })}
                  value={kit.colours[key]}
                  readOnly={readOnly}
                  error={errors[`colours.${key}`] ?? (normaliseHex(kit.colours[key]) ? undefined : t('content.colour.invalid'))}
                  onChange={(value) => setColour(key, value)}
                />
              ))}
            </div>
          </Card>

          <Card title={t('content.contrast.title')}>
            <p className="content-muted">{t('content.contrast.intro')}</p>
            {!coloursValid ? (
              <p className="content-muted">{t('content.contrast.fixColours')}</p>
            ) : (
              <ul className="mkt-contrast-list">
                {checks.map((check) => (
                  <ContrastRow
                    key={check.pair}
                    label={t(pairKey(check.pair))}
                    foreground={check.foreground}
                    background={check.background}
                    sample={t('content.contrast.sample')}
                    ratioText={t('content.contrast.ratio', { ratio: check.ratio, aa: check.aa, aaa: check.aaa })}
                    levelText={t(levelKey(check.level))}
                    tone={CONTRAST_TONE[check.level]}
                    detail={t(check.size === 'large' ? 'content.contrast.large' : 'content.contrast.normal')}
                  >
                    {check.level === 'fail' && (
                      <div className="content-keep">
                        <CheckboxField
                          label={t('content.contrast.keep')}
                          checked={Boolean(keep[check.pair]?.on)}
                          disabled={readOnly}
                          onChange={(event) => setKeep({ ...keep, [check.pair]: { on: event.target.checked, reason: keep[check.pair]?.reason ?? '' } })}
                        />
                        {keep[check.pair]?.on && (
                          <TextField
                            label={t('content.contrast.reason')}
                            value={keep[check.pair]?.reason ?? ''}
                            maxLength={300}
                            required
                            readOnly={readOnly}
                            error={Object.entries(errors).find(([field]) => field.startsWith('contrastKeep.') && field.endsWith('.reason'))?.[1]}
                            onChange={(event) => setKeep({ ...keep, [check.pair]: { on: true, reason: event.target.value } })}
                          />
                        )}
                      </div>
                    )}
                  </ContrastRow>
                ))}
              </ul>
            )}
          </Card>

          <Card title={t('content.kit.fonts')}>
            <div className="content-grid">
              {(['heading', 'body'] as const).map((key) => (
                <SelectField
                  key={key}
                  label={t(`content.font.${key}` as MessageKey)}
                  value={kit.fonts[key]}
                  options={fontOptions}
                  disabled={readOnly}
                  error={errors[`fonts.${key}`]}
                  help={t('content.font.fallback', { stack: fontOf(kit.fonts[key]).stack })}
                  onChange={(event) => setKit({ ...kit, fonts: { ...kit.fonts, [key]: event.target.value } })}
                />
              ))}
            </div>
            <p className="content-muted">{t('content.font.note')}</p>
          </Card>

          <Card title={t('content.kit.voice')} icon="comment">
            <p>{render?.voice.configured ? render.voice.description || t('content.voice.configured') : t('content.voice.notSet')}</p>
            {render && <p className="content-muted">{t('content.voice.tone', { tone: t(`content.voice.formality.${render.voice.tone.formality}` as MessageKey) })}</p>}
            <Link className="btn btn-outline" href={v.voiceHref}>
              {t('content.voice.open')}
            </Link>
          </Card>

          <Card title={t('content.kit.footer')}>
            <p className="content-muted">{t(v.footerRules.unsubscribeRequired ? 'content.footer.introUnsubscribe' : 'content.footer.intro', { placeholder: UNSUBSCRIBE_PLACEHOLDER, language: t(`content.lang.${v.brand.defaultLanguage}` as MessageKey) })}</p>
            <Tabs
              id="kit-footer"
              label={t('content.kit.footer')}
              items={LANGS.map((lang) => ({ id: lang, label: `${t(`content.lang.${lang}` as MessageKey)}${lang === v.brand.defaultLanguage ? ` · ${t('content.footer.main')}` : ''}${footerErrors(lang) ? ' !' : ''}` }))}
              selected={footerLang}
              onSelect={(id) => setFooterLang(id as Lang)}
            />
            <div role="tabpanel" id={`kit-footer-panel-${footerLang}`} aria-labelledby={`kit-footer-tab-${footerLang}`} className="content-form" lang={footerLang} dir={footerLang === 'ar' ? 'rtl' : 'ltr'}>
              {FOOTER_FIELDS.map((field) =>
                field === 'address' || field === 'legal' ? (
                  <TextAreaField
                    key={field}
                    label={t(`content.footer.${field}` as MessageKey)}
                    rows={field === 'legal' ? 3 : 2}
                    maxLength={field === 'legal' ? 1000 : 300}
                    readOnly={readOnly}
                    required={field === 'address'}
                    value={kit.footers[footerLang]?.[field] ?? ''}
                    error={errors[`footers.${footerLang}.${field}`]}
                    onChange={(event) => setFooter(footerLang, field, event.target.value)}
                  />
                ) : (
                  <TextField
                    key={field}
                    label={t(`content.footer.${field}` as MessageKey)}
                    maxLength={field === 'unsubscribeLine' ? 300 : 120}
                    readOnly={readOnly}
                    required={field === 'senderName' || field === 'unsubscribeLine'}
                    help={field === 'unsubscribeLine' ? t('content.footer.unsubscribeHelp', { placeholder: UNSUBSCRIBE_PLACEHOLDER }) : undefined}
                    value={kit.footers[footerLang]?.[field] ?? ''}
                    error={errors[`footers.${footerLang}.${field}`]}
                    onChange={(event) => setFooter(footerLang, field, event.target.value)}
                  />
                ),
              )}
            </div>
          </Card>

          {v.warnings.length > 0 && (
            <Card title={t('content.warnings')}>
              <ul className="content-list content-warnings">
                {v.warnings.map((warning, index) => (
                  <li key={`${warning.code}-${index}`}>
                    <StatusChip tone="warning">{t('content.warning')}</StatusChip>{' '}
                    {t(`content.warning.${warning.code.replace(/_/g, '-')}` as MessageKey, { language: warning.language ? t(`content.lang.${warning.language}` as MessageKey) : '', font: warning.font ?? '' })}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {!readOnly && (
            <Card>
              <TextField label={t('content.kit.note')} help={t('content.kit.noteHelp')} value={note} maxLength={300} error={errors.note} onChange={(event) => setNote(event.target.value)} />
              <div className="content-actions">
                <Button variant="primary" icon="save" loading={busy} onClick={() => void save()}>
                  {t('content.kit.save')}
                </Button>
              </div>
            </Card>
          )}
        </div>

        <div className="content-kit-side">
          <Card title={t('content.kit.preview')}>
            <SelectField label={t('content.kit.previewLanguage')} value={previewLang} options={LANGS.map((lang) => ({ value: lang, label: t(`content.lang.${lang}` as MessageKey) }))} onChange={(event) => setPreviewLang(event.target.value as Lang)} />
            <div className="content-brand-preview" style={previewStyle} lang={previewLang} dir={previewLang === 'ar' ? 'rtl' : 'ltr'} aria-label={t('content.kit.previewLabel')}>
              <div className="content-brand-preview-head">{logos.light ? <img src={fileUrl(logos.light.url)} alt={render?.logos.light?.alt ?? logos.light.name} /> : <strong>{v.brand.name}</strong>}</div>
              <p className="content-brand-preview-title">{t('content.preview.heading')}</p>
              <p className="content-brand-preview-body">{t('content.preview.body')}</p>
              <span className="content-brand-preview-button">{t('content.preview.button')}</span>
              <div className="content-brand-preview-accent" aria-hidden="true" />
              {shown ? (
                <div className="content-brand-preview-footer" lang={shown.lang} dir={shown.lang === 'ar' ? 'rtl' : 'ltr'}>
                  <p>
                    <strong>{shown.footer.senderName}</strong>
                  </p>
                  <p>{shown.footer.address}</p>
                  {shown.footer.registration && <p>{shown.footer.registration}</p>}
                  <p>
                    {shown.footer.unsubscribeLine.split(UNSUBSCRIBE_PLACEHOLDER).map((part, index, parts) => (
                      <span key={index}>
                        {part}
                        {index < parts.length - 1 && <u>{t('content.preview.unsubscribe')}</u>}
                      </span>
                    ))}
                  </p>
                  {shown.footer.legal && <p>{shown.footer.legal}</p>}
                </div>
              ) : (
                <p className="content-brand-preview-footer">{t('content.preview.noFooter')}</p>
              )}
            </div>
            {shown && shown.lang !== previewLang && <p className="content-muted">{t('content.preview.fallback', { language: t(`content.lang.${shown.lang}` as MessageKey) })}</p>}
            <p className="content-muted">{t('content.preview.fontsNote')}</p>
          </Card>

          <Card title={t('content.kit.history')}>
            {props.versions.length === 0 ? (
              <p className="content-muted">{t('content.history.none')}</p>
            ) : (
              <>
                <HistoryList
                  label={t('content.kit.history')}
                  entries={props.versions.map((version, index) => ({
                    id: String(version.version),
                    who: version.savedBy,
                    what: `${t('content.history.version', { n: version.version })}${version.restoredFrom ? ` · ${t('content.history.restoredFrom', { n: version.restoredFrom })}` : ''}${
                      index === props.versions.length - 1 && !version.restoredFrom ? ` · ${t('content.history.first')}` : version.changes.length ? ` · ${version.changes.slice(0, 4).map((change) => changeLabel(t, change.path)).join(', ')}${version.changes.length > 4 ? ` ${t('content.history.more', { n: version.changes.length - 4 })}` : ''}` : ''
                    }`,
                    when: formatDateTime(t, version.savedAt, props.timeZone),
                    comment: [version.note, ...version.contrastKept.map((kept) => t('content.history.kept', { pair: t(pairKey(kept.pair)), ratio: kept.ratio, reason: kept.reason }))].filter(Boolean).join(' · ') || undefined,
                  }))}
                />
                {!readOnly && (
                  <ul className="content-list">
                    {props.versions.slice(1).map((version) => (
                      <li key={version.version}>
                        <span>{t('content.history.version', { n: version.version })}</span>
                        <Button size="sm" variant="tertiary" icon="undo" onClick={() => setRestoring(version)}>
                          {t('content.history.restore')}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </>
            )}
          </Card>
        </div>
      </div>
      {picking && (
        <LogoPicker
          brandId={v.brand.id}
          slot={picking}
          onClose={() => setPicking(null)}
          onPick={(asset) => {
            setLogos({ ...logos, [picking]: { id: asset.id, name: asset.name, status: asset.status, url: asset.thumbUrl ?? '' } });
            setKit({ ...kit, logos: { ...kit.logos, [picking]: asset.id } });
            setPicking(null);
          }}
        />
      )}
      <Modal
        open={restoring !== null}
        onClose={() => setRestoring(null)}
        title={t('content.history.restoreTitle', { n: restoring?.version ?? 0 })}
        footer={
          <>
            <Button onClick={() => setRestoring(null)}>{t('content.cancel')}</Button>
            <Button variant="primary" disabled={busy} onClick={() => restoring && void restore(restoring)}>
              {t('content.history.restore')}
            </Button>
          </>
        }
      >
        <p>{t('content.history.restoreText', { n: restoring?.version ?? 0 })}</p>
      </Modal>
    </>
  );
}

/** Pick a logo: active images of this brand or for all brands (the brand kit accepts only those). */
function LogoPicker(props: { brandId: string; slot: LogoSlot; onClose: () => void; onPick: (asset: Asset) => void }) {
  const { t } = useI18n();
  const [items, setItems] = useState<Asset[] | null>(null);
  useEffect(() => {
    void api<{ items: Asset[] }>('/v1/assets?type=image').then((result) => setItems(result.ok ? result.data.items.filter((asset) => asset.brandId === null || asset.brandId === props.brandId) : []));
  }, [props.brandId]);
  return (
    <Modal open onClose={props.onClose} title={t('content.logo.pickTitle', { slot: t(`content.logo.${props.slot}` as MessageKey) })} description={t('content.logo.pickHelp')}>
      {items === null ? (
        <p className="content-muted">{t('content.loading')}</p>
      ) : items.length === 0 ? (
        <EmptyState icon="folder" title={t('content.logo.noImages')} />
      ) : (
        <AssetGrid label={t('content.title')}>
          {items.map((asset) => (
            <AssetTile key={asset.id} name={asset.name} thumbUrl={asset.thumbUrl ? fileUrl(asset.thumbUrl) : null} meta={asset.brandName ?? t('content.allBrands')} onSelect={() => props.onPick(asset)} />
          ))}
        </AssetGrid>
      )}
    </Modal>
  );
}
