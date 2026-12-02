'use client';

import { Button, Card, CheckboxField, Chip, EmptyState, FilterSelect, NoResults, PageHeader, SearchField, SegmentedControl, SelectField, SideSheet, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { MessagePreview } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { ContentNav } from '@/components/content/content-nav';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { LANGS, type Lang } from '@/lib/content';
import {
  CATEGORIES,
  type Category,
  type Channel,
  CHANNELS,
  channelKey,
  type Preview,
  type StarterList,
  type StarterSummary,
  STATUS_TONES,
  STATUSES,
  statusKey,
  type ContentSettings,
  type FlaggedUsage,
  type TemplateDetail,
  type TemplateList,
  type TemplateQuery,
  templateQueryString,
} from '@/lib/templates';
import { TemplateChecks, TemplatePreview } from './template-preview';

type Brand = { id: string; name: string };

/** The fields of a thumbnail: the snippet's title in the channel's title field, its text as the body. */
function thumbFields(channel: Channel, snippet: { title: string; text: string }): Record<string, string> {
  const titleField = channel === 'email' ? 'subject' : channel === 'whatsapp' ? 'header' : channel === 'push' ? 'title' : channel === 'landing_page' ? 'headline' : '';
  return { ...(titleField && { [titleField]: snippet.title }), body: snippet.text };
}

/**
 * M05-03: the template gallery — the company's own templates (filters by channel, language and
 * status, search, a thumbnail of each on its channel) and the read-only starters for the country's
 * seasons, which are duplicated into the company's own. M05-04: the company setting "Only approved
 * content can be scheduled".
 */
export function TemplatesGallery(props: { list: TemplateList | null; starters: StarterList | null; brands: Brand[]; query: TemplateQuery; settings: ContentSettings | null; canDraft?: boolean }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const { query } = props;
  const tab = query.tab === 'starters' ? 'starters' : 'own';
  const [search, setSearch] = useState(query.q ?? '');
  const [approvedOnly, setApprovedOnly] = useState(props.settings?.approvedOnly ?? true);
  const [flagged, setFlagged] = useState<FlaggedUsage[]>(props.settings?.flagged ?? []);
  const [starter, setStarter] = useState<StarterSummary | null>(null);
  const [creating, setCreating] = useState(false);
  const canEdit = (tab === 'own' ? props.list?.canEdit : props.starters?.canEdit) ?? false;
  const go = (next: TemplateQuery) => router.push(`/content/templates${templateQueryString(next)}`);
  const set = (change: TemplateQuery) => go({ ...query, ...change });
  const lang = (LANGS as string[]).includes(locale) ? (locale as Lang) : 'en';

  useEffect(() => {
    if (search === (query.q ?? '')) return;
    const timer = window.setTimeout(() => set({ q: search.trim() || undefined }), 350);
    return () => window.clearTimeout(timer);
    // Only the typed text starts a new search.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  async function saveSetting(value: boolean) {
    setApprovedOnly(value);
    const result = await api<ContentSettings>('/v1/content-settings', { method: 'PUT', body: { approvedOnly: value } });
    if (!result.ok) {
      setApprovedOnly(!value);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setFlagged(result.data.flagged ?? []);
    toast.show({ tone: 'success', message: t(value ? 'templates.setting.on' : 'templates.setting.off') });
  }

  const items = props.list?.items ?? [];
  const starters = props.starters?.items ?? [];
  const filtered = Boolean(query.q || query.channel || query.language || query.status || query.season);

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={t('templates.title')}
        subtitle={t('templates.subtitle')}
        count={tab === 'own' && props.list ? items.length : undefined}
        actions={
          props.list?.canEdit && (
            <>
              {props.canDraft && (
                <Button icon="ai" onClick={() => router.push('/content/templates/draft')}>
                  {t('templates.ai.title')}
                </Button>
              )}
              <Button variant="primary" icon="add" onClick={() => setCreating(true)}>
                {t('templates.new')}
              </Button>
            </>
          )
        }
      />
      <ContentNav />
      <Card className="tpl-setting">
        {props.settings?.canEdit ? (
          <CheckboxField label={t('templates.setting.label')} checked={approvedOnly} onChange={(event) => void saveSetting(event.target.checked)} />
        ) : (
          <p className="content-muted">{t(approvedOnly ? 'templates.setting.isOn' : 'templates.setting.isOff')}</p>
        )}
        <p className="content-muted">{t('templates.setting.help')}</p>
        {approvedOnly && flagged.length > 0 && (
          <div className="tpl-flagged" role="status">
            <p>
              <strong>{t('templates.setting.flaggedTitle', { count: flagged.length })}</strong> {t('templates.setting.flaggedHelp')}
            </p>
            <ul>
              {flagged.map((row) => (
                <li key={`${row.type}-${row.targetId}-${row.variant}`}>
                  <Link href={row.type === 'activity' ? `/campaigns/${row.campaign.id}?tab=activities` : `/campaigns/${row.campaign.id}?tab=abTests`}>
                    <bdi>{row.campaign.name}</bdi> · <bdi>{row.label}</bdi>
                    {row.variant ? ` · ${row.variant}` : ''}
                  </Link>{' '}
                  — <bdi>{row.name}</bdi> {t('templates.setting.flaggedVersion', { version: row.version })}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Card>
      <div className="tpl-toolbar">
        <SegmentedControl
          label={t('templates.tabs')}
          value={tab}
          options={[
            { value: 'own', label: t('templates.tab.own') },
            { value: 'starters', label: t('templates.tab.starters') },
          ]}
          onChange={(value) => go({ tab: value === 'starters' ? 'starters' : undefined })}
        />
      </div>
      <Card>
        <div className="content-filters">
          <SearchField label={t('templates.search')} placeholder={t('templates.searchPlaceholder')} value={search} onChange={(event) => setSearch(event.target.value)} />
          <FilterSelect label={t('templates.filter.channel')} value={query.channel ?? ''} options={[{ value: '', label: t('templates.filter.anyChannel') }, ...CHANNELS.map((channel) => ({ value: channel, label: t(channelKey(channel)) }))]} onChange={(event) => set({ channel: event.target.value || undefined })} />
          <FilterSelect label={t('templates.filter.language')} value={query.language ?? ''} options={[{ value: '', label: t('templates.filter.anyLanguage') }, ...LANGS.map((code) => ({ value: code, label: t(`content.lang.${code}` as MessageKey) }))]} onChange={(event) => set({ language: event.target.value || undefined })} />
          {tab === 'own' ? (
            <FilterSelect label={t('templates.filter.status')} value={query.status ?? ''} options={[{ value: '', label: t('templates.filter.anyStatus') }, ...STATUSES.map((status) => ({ value: status, label: `${t(statusKey(status))} (${props.list?.counts[status] ?? 0})` }))]} onChange={(event) => set({ status: event.target.value || undefined })} />
          ) : (
            <FilterSelect label={t('templates.filter.season')} value={query.season ?? ''} options={[{ value: '', label: t('templates.filter.anySeason') }, ...(props.starters?.seasons ?? []).map((season) => ({ value: season.id, label: season.name[lang] }))]} onChange={(event) => set({ season: event.target.value || undefined })} />
          )}
        </div>
        {tab === 'own' ? (
          !props.list ? (
            <EmptyState icon="error" title={t('templates.loadFailed')} />
          ) : items.length === 0 ? (
            filtered ? (
              <NoResults title={t('templates.noResults')} clearLabel={t('templates.clearFilters')} onClear={() => go({})} />
            ) : (
              <EmptyState icon="empty" title={t('templates.none')} text={t('templates.noneHelp')} />
            )
          ) : (
            <ul className="tpl-grid">
              {items.map((item) => (
                <li key={item.id}>
                  <Link href={`/content/templates/${item.id}`} className="tpl-card">
                    <MessagePreview
                      compact
                      channel={item.channel}
                      fields={thumbFields(item.channel, item.snippet)}
                      brandName={item.brand.name}
                      colours={{ ...item.colours, buttonText: item.colours.background }}
                      language={item.language}
                      direction={item.language === 'ar' ? 'rtl' : 'ltr'}
                      labels={{ preview: t('templates.preview.thumb', { name: item.name }), subject: t('templates.field.subject'), preheader: t('templates.field.preheader'), from: t('templates.preview.from') }}
                    />
                    <span className="tpl-card-name">
                      <bdi>{item.name}</bdi>
                    </span>
                    <span className="tpl-card-meta">
                      <StatusChip tone={STATUS_TONES[item.status]} icon={item.status === 'awaiting_approval' ? 'clock' : undefined}>
                        {t(statusKey(item.status))}
                      </StatusChip>
                      <Chip>{t(channelKey(item.channel))}</Chip>
                      <Chip>{t(`content.lang.${item.language}` as MessageKey)}</Chip>
                      {item.aiDraft && <Chip icon="ai">{t('templates.ai.marker')}</Chip>}
                    </span>
                    <span className="content-muted">
                      {t('templates.card.meta', { brand: item.brand.name, version: item.version })}
                      {item.approvedVersion !== null && item.approvedVersion !== item.version ? ` · ${t('templates.card.approvedVersion', { version: item.approvedVersion })}` : ''}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )
        ) : starters.length === 0 ? (
          <NoResults title={t('templates.noResults')} clearLabel={t('templates.clearFilters')} onClear={() => go({ tab: 'starters' })} />
        ) : (
          <>
            <p className="content-muted tpl-starter-note">{t('templates.starters.note', { country: t(`templates.country.${props.starters?.country ?? 'IN'}` as MessageKey) })}</p>
            <ul className="tpl-grid">
              {starters.map((item) => (
                <li key={item.key}>
                  <button type="button" className="tpl-card" onClick={() => setStarter(item)}>
                    <MessagePreview
                      compact
                      channel={item.channel}
                      fields={thumbFields(item.channel, item.snippet)}
                      brandName={props.starters?.previewBrand?.name ?? ''}
                      language={item.language}
                      direction={item.language === 'ar' ? 'rtl' : 'ltr'}
                      labels={{ preview: t('templates.preview.thumb', { name: item.seasonName[lang] }), subject: t('templates.field.subject'), preheader: t('templates.field.preheader'), from: t('templates.preview.from') }}
                    />
                    <span className="tpl-card-name">{t('templates.starter.name', { season: item.seasonName[lang], channel: t(channelKey(item.channel)) })}</span>
                    <span className="tpl-card-meta">
                      <Chip icon="lock">{t('templates.starter.readOnly')}</Chip>
                      <Chip>{t(`content.lang.${item.language}` as MessageKey)}</Chip>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Card>
      {starter && <StarterSheet starter={starter} brands={props.brands} canEdit={canEdit} onClose={() => setStarter(null)} />}
      {creating && <NewTemplateSheet brands={props.brands} onClose={() => setCreating(false)} />}
    </>
  );
}

/** A starter: its preview for a brand, and "Use this starter" (a Draft copy in our templates). */
function StarterSheet(props: { starter: StarterSummary; brands: Brand[]; canEdit: boolean; onClose: () => void }) {
  const { t, locale } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const lang = (LANGS as string[]).includes(locale) ? (locale as Lang) : 'en';
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [name, setName] = useState(t('templates.starter.name', { season: props.starter.seasonName[props.starter.language], channel: t(channelKey(props.starter.channel)) }));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    void api<{ preview: Preview }>(`/v1/templates/starters/${props.starter.key}${brandId ? `?brand=${brandId}` : ''}`).then((result) => {
      if (live) setPreview(result.ok ? result.data.preview : null);
    });
    return () => {
      live = false;
    };
  }, [props.starter.key, brandId]);

  async function use() {
    setBusy(true);
    const result = await api<TemplateDetail>(`/v1/templates/starters/${props.starter.key}/duplicate`, { method: 'POST', body: { brandId, name } });
    setBusy(false);
    if (!result.ok) {
      const fields = fieldErrors(result.problem);
      setErrors(Object.keys(fields).length ? fields : { form: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: t('templates.starter.copied', { name: result.data.name }) });
    router.push(`/content/templates/${result.data.id}`);
  }

  return (
    <SideSheet
      open
      size="lg"
      onClose={props.onClose}
      title={t('templates.starter.name', { season: props.starter.seasonName[lang], channel: t(channelKey(props.starter.channel)) })}
      description={t('templates.starter.sheetText')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('templates.cancel')}</Button>
          {props.canEdit && (
            <Button variant="primary" icon="copy" loading={busy} disabled={!brandId} onClick={() => void use()}>
              {t('templates.starter.use')}
            </Button>
          )}
        </>
      )}
    >
      <div className="content-form">
        <SelectField label={t('templates.field.brandId')} value={brandId} error={errors.brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
        {props.canEdit && <TextField label={t('templates.field.name')} value={name} error={errors.name} maxLength={120} onChange={(event) => setName(event.target.value)} />}
        {errors.form && (
          <p className="tpl-error" role="alert">
            {errors.form}
          </p>
        )}
        {preview ? (
          <>
            <TemplatePreview channel={props.starter.channel} preview={preview} />
            <TemplateChecks channel={props.starter.channel} preview={preview} />
          </>
        ) : (
          <p className="content-muted">{t('templates.loading')}</p>
        )}
      </div>
    </SideSheet>
  );
}

/** "New template": brand, channel, language, category and name; the editor opens to write it. */
function NewTemplateSheet(props: { brands: Brand[]; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [channel, setChannel] = useState<Channel>('email');
  const [language, setLanguage] = useState<Lang>('en');
  const [category, setCategory] = useState<Category>('promotional');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  // M06-02: an email is built from blocks (the email builder) unless plain text is chosen.
  const [how, setHow] = useState<'blocks' | 'text'>('blocks');

  function next() {
    if (!name.trim()) {
      setError(t('templates.nameRequired'));
      return;
    }
    const params = new URLSearchParams({ brand: brandId, channel, language, category, name: name.trim() });
    if (channel === 'email' && how === 'blocks') {
      params.delete('channel');
      router.push(`/content/templates/builder?${params.toString()}`);
      return;
    }
    router.push(`/content/templates/new?${params.toString()}`);
  }

  return (
    <SideSheet
      open
      onClose={props.onClose}
      title={t('templates.new')}
      description={t('templates.newText')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('templates.cancel')}</Button>
          <Button variant="primary" icon="forward" disabled={!brandId} onClick={next}>
            {t('templates.newContinue')}
          </Button>
        </>
      )}
    >
      <div className="content-form">
        <TextField label={t('templates.field.name')} required value={name} error={error ?? undefined} maxLength={120} onChange={(event) => setName(event.target.value)} />
        <SelectField label={t('templates.field.brandId')} value={brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
        <SelectField label={t('templates.field.channel')} value={channel} options={CHANNELS.map((value) => ({ value, label: t(channelKey(value)) }))} onChange={(event) => setChannel(event.target.value as Channel)} />
        {channel === 'email' && (
          <SelectField
            label={t('emailBuilder.how')}
            value={how}
            options={[
              { value: 'blocks', label: t('emailBuilder.how.blocks') },
              { value: 'text', label: t('emailBuilder.how.text') },
            ]}
            onChange={(event) => setHow(event.target.value as 'blocks' | 'text')}
          />
        )}
        <SelectField label={t('templates.field.language')} value={language} options={LANGS.map((value) => ({ value, label: t(`content.lang.${value}` as MessageKey) }))} onChange={(event) => setLanguage(event.target.value as Lang)} />
        <SelectField label={t('templates.field.category')} help={t('templates.categoryHelp')} value={category} options={CATEGORIES.map((value) => ({ value, label: t(`templates.category.${value}` as MessageKey) }))} onChange={(event) => setCategory(event.target.value as Category)} />
      </div>
    </SideSheet>
  );
}
