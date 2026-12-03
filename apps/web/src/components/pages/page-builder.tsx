'use client';

import { Button, Card, ConfirmDialog, DataGrid, EmptyState, KpiCard, KpiStrip, PageHeader, SegmentedControl, SelectField, SideSheet, StatusChip, SupportBanner, TabPanel, Tabs, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { directionOf, type ImageChoice, PAGE_BLOCK_TYPES, PAGE_STATUS_TONE, type PageDetail, type PageDocument, type PagesOptions, rateOf } from '@/lib/pages';
import { BlockEditor, PageFrame } from './block-editor';
import { CopyField } from './domains-panel';

type Tab = 'build' | 'settings' | 'versions' | 'results';

/** The brand's library pictures (this brand's and those for all brands). */
export function useBrandImages(brandId: string): ImageChoice[] {
  const [images, setImages] = useState<ImageChoice[]>([]);
  useEffect(() => {
    void api<{ items: { id: string; name: string; brandId: string | null; status: string }[] }>('/v1/assets?type=image').then((result) =>
      setImages(result.ok ? result.data.items.filter((asset) => asset.status === 'active' && (asset.brandId === null || asset.brandId === brandId)).map((asset) => ({ id: asset.id, name: asset.name })) : []),
    );
  }, [brandId]);
  return images;
}

/** Renders the draft (debounced) for the preview frame. */
export function usePreview(path: string, body: unknown, delay = 500): string {
  const [html, setHtml] = useState('');
  const key = JSON.stringify(body);
  useEffect(() => {
    const timer = setTimeout(() => {
      void api<{ html: string }>(path, { method: 'POST', body: JSON.parse(key) }).then((result) => {
        if (result.ok) setHtml(result.data.html);
      });
    }, delay);
    return () => clearTimeout(timer);
  }, [path, key, delay]);
  return html;
}

/**
 * The landing page builder (M08-02): blocks on the left, the page as visitors will see it on the
 * right (desktop or phone). Save keeps a draft; Publish makes a new, unchangeable version and puts
 * it live; Unpublish takes it offline; an earlier version can be restored (published again as a new
 * version). Settings holds the address and what search engines and link previews show.
 */
export function PageBuilder(props: { initial: PageDetail; options: PagesOptions; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [detail, setDetail] = useState(props.initial);
  const [draft, setDraft] = useState<PageDocument>(props.initial.draft);
  const [name, setName] = useState(props.initial.name);
  const [slug, setSlug] = useState(props.initial.slug);
  const [dirty, setDirty] = useState(false);
  const [tab, setTab] = useState<Tab>('build');
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [confirm, setConfirm] = useState<'unpublish' | 'archive' | { restore: number } | null>(null);
  const [viewing, setViewing] = useState<{ version: number; html: string } | null>(null);
  const readOnly = !props.canEdit || detail.status === 'archived';
  const images = useBrandImages(detail.brand.id);
  const forms = props.options.forms.filter((form) => form.brandId === detail.brand.id);
  const preview = usePreview(`/v1/pages/${detail.id}/preview`, { document: draft });
  const errors = fieldErrors(problem);
  const site = props.options.brands.find((brand) => brand.id === detail.brand.id);
  const address = `${props.options.origin}/p/${site?.siteSlug ?? detail.site.slug}/${slug}`;

  const change = (next: PageDocument) => {
    setDraft(next);
    setDirty(true);
  };

  async function save(): Promise<boolean> {
    setBusy('save');
    setProblem(null);
    const result = await api<PageDetail>(`/v1/pages/${detail.id}`, { method: 'PUT', body: { name, slug, document: draft } });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return false;
    }
    setDetail(result.data);
    setDraft(result.data.draft);
    setDirty(false);
    toast.show({ tone: 'success', message: t('pages.builder.saved') });
    return true;
  }

  async function act(action: 'publish' | 'unpublish' | 'archive' | 'restore', body?: unknown) {
    if (action === 'publish' && dirty && !(await save())) return;
    setBusy(action);
    setProblem(null);
    const result = await api<PageDetail | { archived: true }>(`/v1/pages/${detail.id}/${action}`, { method: 'POST', body });
    setBusy('');
    setConfirm(null);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    if (action === 'archive') {
      toast.show({ tone: 'success', message: t('pages.builder.archived') });
      router.push('/pages');
      return;
    }
    const next = result.data as PageDetail;
    setDetail(next);
    setDraft(next.draft);
    setDirty(false);
    toast.show({ tone: 'success', message: action === 'unpublish' ? t('pages.builder.unpublished') : t('pages.builder.published', { version: next.liveVersion ?? 1 }) });
    router.refresh();
  }

  async function view(version: number) {
    const result = await api<{ version: number; html: string }>(`/v1/pages/${detail.id}/versions/${version}`);
    if (result.ok) setViewing(result.data);
    else toast.show({ tone: 'error', message: result.problem.message });
  }

  // Problems from the API, named in words a person knows ("Block 3 · Hero: …").
  const problems = useMemo(
    () =>
      (problem?.fields ?? []).map((item) => {
        const match = /^document\.blocks\.(\d+)/.exec(item.field);
        const block = match ? draft.blocks[Number(match[1])] : undefined;
        const named: Record<string, MessageKey> = { name: 'pages.list.name', slug: 'pages.builder.slug', 'document.seo.title': 'pages.builder.seoTitle', 'document.seo.description': 'pages.builder.seoDescription', 'document.seo.ogImageAssetId': 'pages.builder.ogImage' };
        const where = block ? t('pages.builder.problemBlock', { n: Number(match![1]) + 1, block: t(`pages.block.${block.type}` as MessageKey) }) : named[item.field] ? t(named[item.field]!) : item.field;
        return `${where}: ${item.message}`;
      }),
    [problem, draft.blocks, t],
  );

  const live = detail.status === 'published';
  const actions = !readOnly && (
    <>
      {live && (
        <Button icon="lock" loading={busy === 'unpublish'} onClick={() => setConfirm('unpublish')}>
          {t('pages.builder.unpublish')}
        </Button>
      )}
      <Button icon="save" loading={busy === 'save'} disabled={!dirty} onClick={() => void save()}>
        {t('pages.builder.saveDraft')}
      </Button>
      <Button variant="primary" icon="submit" loading={busy === 'publish'} disabled={live && !dirty && !detail.draftChanged} onClick={() => void act('publish')}>
        {t('pages.builder.publish')}
      </Button>
    </>
  );

  return (
    <>
      <PageHeader
        title={name || detail.name}
        breadcrumbs={[{ label: t('pages.title'), href: '/pages' }, { label: detail.name }]}
        linkAs={Link}
        subtitle={
          <span className="pages-status">
            <StatusChip tone={PAGE_STATUS_TONE[detail.status]}>{t(`pages.status.${detail.status}` as MessageKey)}</StatusChip>
            <span>
              {detail.brand.name} · {t(`pages.language.${detail.language}` as MessageKey)}
            </span>
            <span>{detail.liveVersion ? t('pages.builder.versionLive', { version: detail.liveVersion }) : t('pages.builder.notPublished')}</span>
            {(dirty || (detail.draftChanged && detail.liveVersion !== null)) && <span>{t('pages.builder.draftChanges')}</span>}
          </span>
        }
        actions={actions}
      />
      <Tabs
        id="page"
        label={t('pages.builder.tabs')}
        items={[
          { id: 'build', label: t('pages.builder.tabBuild') },
          { id: 'settings', label: t('pages.builder.tabSettings') },
          { id: 'versions', label: t('pages.builder.tabVersions'), count: detail.versions.length },
          { id: 'results', label: t('pages.builder.tabResults') },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as Tab)}
      />
      {problems.length > 0 && (
        <SupportBanner
          title={problem?.message ?? ''}
          text={
            <ul className="pages-problems">
              {problems.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ul>
          }
        />
      )}
      {problem && problems.length === 0 && <SupportBanner title={problem.message} text="" />}
      <TabPanel tabsId="page" id="build" selected={tab === 'build'}>
        <div className="pages-builder">
          <Card title={t('pages.builder.blocks')} titleAs="h2" className="pages-builder-editor">
            <BlockEditor
              blocks={draft.blocks}
              onChange={(blocks) => change({ ...draft, blocks })}
              types={PAGE_BLOCK_TYPES}
              language={detail.language}
              readOnly={readOnly}
              forms={forms}
              images={images}
              problems={errors}
              prefix="document."
            />
          </Card>
          <section className="pages-builder-preview" aria-label={t('pages.builder.preview')}>
            <div className="pages-row">
              <h2 className="pages-subhead">{t('pages.builder.preview')}</h2>
              <SegmentedControl
                label={t('pages.builder.previewOn')}
                value={width}
                options={[
                  { value: 'desktop', label: t('pages.builder.desktop') },
                  { value: 'mobile', label: t('pages.builder.mobile') },
                ]}
                onChange={setWidth}
              />
            </div>
            {preview ? <PageFrame html={preview} title={t('pages.builder.previewTitle', { name })} width={width} /> : <p className="muted">{t('pages.loading')}</p>}
            <p className="muted">{t('pages.builder.previewNote')}</p>
          </section>
        </div>
      </TabPanel>
      <TabPanel tabsId="page" id="settings" selected={tab === 'settings'}>
        <div className="pages-settings">
          <Card title={t('pages.builder.address')} titleAs="h2">
            <div className="pages-stack">
              <TextField label={t('pages.list.name')} required value={name} readOnly={readOnly} error={errors.name} maxLength={120} onChange={(event) => (setName(event.target.value), setDirty(true))} />
              <TextField label={t('pages.builder.slug')} help={t('pages.builder.slugHelp')} required dir="ltr" value={slug} readOnly={readOnly} error={errors.slug} maxLength={60} onChange={(event) => (setSlug(event.target.value), setDirty(true))} />
              <CopyField label={t('pages.builder.defaultAddress')} value={address} />
              {live && (
                <p>
                  <a href={detail.url} target="_blank" rel="noopener">
                    {t('pages.builder.openLive')}
                  </a>
                </p>
              )}
              {detail.domains.length > 0 ? (
                <ul className="pages-facts">
                  {detail.domains.map((domain) => (
                    <li key={domain.domain}>
                      <bdi dir="ltr">{domain.url}</bdi> · {t(`pages.domains.status.${domain.status}` as MessageKey)} · {t(`pages.domains.ssl.${domain.sslStatus}` as MessageKey)}
                      {domain.home && ` · ${t('pages.builder.homeOf')}`}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">
                  {t('pages.builder.noDomain')} <Link href="/pages?tab=domains">{t('pages.builder.addDomain')}</Link>
                </p>
              )}
            </div>
          </Card>
          <Card title={t('pages.builder.seo')} titleAs="h2">
            <div className="pages-stack" dir={directionOf(detail.language)} lang={detail.language}>
              <TextField label={t('pages.builder.seoTitle')} help={t('pages.builder.seoTitleHelp')} value={draft.seo.title} readOnly={readOnly} maxLength={70} error={errors['document.seo.title']} onChange={(event) => change({ ...draft, seo: { ...draft.seo, title: event.target.value } })} />
              <TextAreaField label={t('pages.builder.seoDescription')} rows={2} value={draft.seo.description} readOnly={readOnly} maxLength={160} error={errors['document.seo.description']} onChange={(event) => change({ ...draft, seo: { ...draft.seo, description: event.target.value } })} />
            </div>
            <div className="pages-stack pages-section">
              <SelectField
                label={t('pages.builder.ogImage')}
                help={t('pages.builder.ogImageHelp')}
                value={draft.seo.ogImageAssetId ?? ''}
                disabled={readOnly}
                error={errors['document.seo.ogImageAssetId']}
                options={[{ value: '', label: t('pages.field.noImage') }, ...images.map((image) => ({ value: image.id, label: image.name }))]}
                onChange={(event) => change({ ...draft, seo: { ...draft.seo, ogImageAssetId: event.target.value || null } })}
              />
            </div>
          </Card>
          {props.canEdit && detail.status !== 'archived' && (
            <Card title={t('pages.builder.archiveTitle')} titleAs="h2">
              <p className="muted">{t('pages.builder.archiveHelp')}</p>
              <Button icon="delete" onClick={() => setConfirm('archive')}>
                {t('pages.builder.archive')}
              </Button>
            </Card>
          )}
        </div>
      </TabPanel>
      <TabPanel tabsId="page" id="versions" selected={tab === 'versions'}>
        {detail.versions.length === 0 ? (
          <EmptyState title={t('pages.versions.emptyTitle')} text={t('pages.versions.emptyText')} />
        ) : (
          <DataGrid
            label={t('pages.builder.tabVersions')}
            rows={detail.versions}
            rowKey={(row) => String(row.version)}
            columns={[
              { id: 'version', header: t('pages.versions.version'), value: (row) => row.version, render: (row) => <span className="pages-status">{t('pages.versions.number', { version: row.version })}{row.live && <StatusChip tone="success">{t('pages.versions.live')}</StatusChip>}</span>, mobile: 'title' },
              { id: 'title', header: t('pages.versions.title'), value: (row) => row.title, mobile: 'subtitle' },
              { id: 'published', header: t('pages.versions.publishedAt'), value: (row) => formatDateTime(t, row.publishedAt, props.timeZone), mobile: true },
              { id: 'by', header: t('pages.versions.by'), value: (row) => row.publishedBy, desktopOnly: true },
              { id: 'from', header: t('pages.versions.restoredFrom'), value: (row) => (row.restoredFrom ? t('pages.versions.number', { version: row.restoredFrom }) : ''), desktopOnly: true },
              {
                id: 'actions',
                header: t('pages.versions.actions'),
                value: () => '',
                render: (row) => (
                  <span className="pages-inline">
                    <Button size="sm" icon="view" onClick={() => void view(row.version)}>
                      {t('pages.versions.view')}
                    </Button>
                    {!readOnly && !row.live && (
                      <Button size="sm" icon="undo" onClick={() => setConfirm({ restore: row.version })}>
                        {t('pages.versions.restore')}
                      </Button>
                    )}
                  </span>
                ),
              },
            ]}
          />
        )}
      </TabPanel>
      <TabPanel tabsId="page" id="results" selected={tab === 'results'}>
        <KpiStrip label={t('pages.results.label')}>
          <KpiCard label={t('pages.list.views')} value={detail.views} icon="view" />
          <KpiCard label={t('pages.list.conversions')} value={detail.conversions} icon="success" />
          <KpiCard label={t('pages.list.rate')} value={`${rateOf(detail.conversions, detail.views)}%`} icon="percent" />
        </KpiStrip>
        <p className="muted pages-note">{t('pages.results.help')}</p>
        {detail.daily.length === 0 ? (
          <EmptyState title={t('pages.results.emptyTitle')} text={t('pages.results.emptyText')} />
        ) : (
          <DataGrid
            label={t('pages.results.daily')}
            rows={[...detail.daily].reverse()}
            rowKey={(row) => row.day}
            columns={[
              { id: 'day', header: t('pages.results.day'), value: (row) => row.day, mobile: 'title' },
              { id: 'views', header: t('pages.list.views'), value: (row) => row.views, align: 'end', mobile: true },
              { id: 'conversions', header: t('pages.list.conversions'), value: (row) => row.conversions, align: 'end', mobile: true },
              { id: 'rate', header: t('pages.list.rate'), value: (row) => `${rateOf(row.conversions, row.views)}%`, align: 'end' },
            ]}
          />
        )}
      </TabPanel>
      <ConfirmDialog
        open={confirm !== null}
        title={confirm === 'unpublish' ? t('pages.builder.unpublishTitle') : confirm === 'archive' ? t('pages.builder.archiveTitle') : t('pages.versions.restoreTitle', { version: typeof confirm === 'object' && confirm ? confirm.restore : 0 })}
        description={confirm === 'unpublish' ? t('pages.builder.unpublishText') : confirm === 'archive' ? t('pages.builder.archiveHelp') : t('pages.versions.restoreText')}
        confirmLabel={confirm === 'unpublish' ? t('pages.builder.unpublish') : confirm === 'archive' ? t('pages.builder.archive') : t('pages.versions.restore')}
        busy={busy !== ''}
        onCancel={() => setConfirm(null)}
        onConfirm={() => {
          if (confirm === 'unpublish' || confirm === 'archive') void act(confirm);
          else if (confirm) void act('restore', { version: confirm.restore });
        }}
      />
      {viewing && (
        <SideSheet open onClose={() => setViewing(null)} title={t('pages.versions.number', { version: viewing.version })} size="lg">
          <PageFrame html={viewing.html} title={t('pages.versions.number', { version: viewing.version })} width="desktop" />
        </SideSheet>
      )}
    </>
  );
}
