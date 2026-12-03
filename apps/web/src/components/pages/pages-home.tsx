'use client';

import { Button, DataGrid, EmptyState, Modal, PageHeader, SelectField, StatusChip, TabPanel, Tabs, TextField } from '@whinora/whin-ui';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import {
  type DomainView,
  type PageDetail,
  type PageLanguage,
  type PageSummary,
  type PageTemplate,
  type PagesOptions,
  PAGE_STATUS_TONE,
  type PopupDetail,
  type PopupSummary,
  POPUP_STATUS_TONE,
  rateOf,
} from '@/lib/pages';
import { CopyField, DomainsPanel } from './domains-panel';

type Tab = 'pages' | 'popups' | 'domains' | 'script';

/**
 * Landing pages (M08-02, M08-03): the brand pages with their views and form answers, the pop-ups,
 * the custom domains and the site script. content:view reads; content:edit makes and changes.
 */
export function PagesHome(props: { pages: PageSummary[]; popups: PopupSummary[]; domains: { items: DomainView[]; cnameTarget: string }; options: PagesOptions; canEdit: boolean; timeZone: string; tab?: Tab }) {
  const { t } = useI18n();
  const router = useRouter();
  const [tab, setTab] = useState<Tab>(props.tab ?? 'pages');
  const [making, setMaking] = useState<'page' | 'popup' | null>(null);
  const languageName = (language: PageLanguage) => t(`pages.language.${language}` as MessageKey);

  const newButton = props.canEdit && props.options.brands.length > 0 && (
    <>
      <Button icon="add" onClick={() => setMaking('popup')}>
        {t('pages.popups.new')}
      </Button>
      <Button variant="primary" icon="add" onClick={() => setMaking('page')}>
        {t('pages.list.new')}
      </Button>
    </>
  );

  return (
    <>
      <PageHeader title={t('pages.title')} subtitle={t('pages.subtitle')} count={props.pages.length} actions={newButton} />
      <Tabs
        id="pages"
        label={t('pages.tabs')}
        items={[
          { id: 'pages', label: t('pages.tab.pages'), count: props.pages.length },
          { id: 'popups', label: t('pages.tab.popups'), count: props.popups.length },
          { id: 'domains', label: t('pages.tab.domains'), count: props.domains.items.length },
          { id: 'script', label: t('pages.tab.script') },
        ]}
        selected={tab}
        onSelect={(id) => setTab(id as Tab)}
      />
      <TabPanel tabsId="pages" id="pages" selected={tab === 'pages'}>
        {props.pages.length === 0 ? (
          <EmptyState title={t('pages.list.emptyTitle')} text={t('pages.list.emptyText')} />
        ) : (
          <DataGrid
            label={t('pages.tab.pages')}
            rows={props.pages}
            rowKey={(row) => row.id}
            onRowOpen={(row) => router.push(`/pages/${row.id}`)}
            columns={[
              { id: 'name', header: t('pages.list.name'), value: (row) => row.name, render: (row) => <Link href={`/pages/${row.id}`}>{row.name}</Link>, mobile: 'title', sortable: true },
              { id: 'brand', header: t('pages.list.brand'), value: (row) => `${row.brand.name} · ${languageName(row.language)}`, mobile: 'subtitle', sortable: true },
              {
                id: 'status',
                header: t('pages.list.status'),
                value: (row) => t(`pages.status.${row.status}` as MessageKey),
                render: (row) => (
                  <span className="pages-status">
                    <StatusChip tone={PAGE_STATUS_TONE[row.status]}>{t(`pages.status.${row.status}` as MessageKey)}</StatusChip>
                    {row.draftChanged && row.liveVersion !== null && <span className="muted">{t('pages.list.unpublishedChanges')}</span>}
                  </span>
                ),
                mobile: true,
              },
              { id: 'version', header: t('pages.list.version'), value: (row) => row.liveVersion ?? '', align: 'end', desktopOnly: true },
              { id: 'views', header: t('pages.list.views'), value: (row) => row.views, align: 'end', sortable: true, mobile: true },
              { id: 'conversions', header: t('pages.list.conversions'), value: (row) => row.conversions, align: 'end', sortable: true },
              { id: 'rate', header: t('pages.list.rate'), value: (row) => `${rateOf(row.conversions, row.views)}%`, align: 'end', desktopOnly: true },
              { id: 'address', header: t('pages.list.address'), value: (row) => row.url, render: (row) => <bdi dir="ltr" className="pages-url">{new URL(row.url).pathname}</bdi>, desktopOnly: true },
              { id: 'updated', header: t('pages.list.updated'), value: (row) => formatDateTime(t, row.updatedAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
        <p className="muted pages-note">{t('pages.list.periodNote')}</p>
      </TabPanel>
      <TabPanel tabsId="pages" id="popups" selected={tab === 'popups'}>
        {props.popups.length === 0 ? (
          <EmptyState title={t('pages.popups.emptyTitle')} text={t('pages.popups.emptyText')} />
        ) : (
          <DataGrid
            label={t('pages.tab.popups')}
            rows={props.popups}
            rowKey={(row) => row.id}
            onRowOpen={(row) => router.push(`/pages/popups/${row.id}`)}
            columns={[
              { id: 'name', header: t('pages.list.name'), value: (row) => row.name, render: (row) => <Link href={`/pages/popups/${row.id}`}>{row.name}</Link>, mobile: 'title', sortable: true },
              { id: 'brand', header: t('pages.list.brand'), value: (row) => row.brand.name, mobile: 'subtitle', sortable: true },
              {
                id: 'status',
                header: t('pages.list.status'),
                value: (row) => t(`pages.popupStatus.${row.status}` as MessageKey),
                render: (row) => <StatusChip tone={POPUP_STATUS_TONE[row.status]}>{t(`pages.popupStatus.${row.status}` as MessageKey)}</StatusChip>,
                mobile: true,
              },
              { id: 'trigger', header: t('pages.popups.trigger'), value: (row) => t(`pages.trigger.${row.trigger}` as MessageKey), desktopOnly: true },
              { id: 'ab', header: t('pages.popups.abTest'), value: (row) => (row.ab ? (row.winner ? t('pages.popups.winnerIs', { variant: row.winner.toUpperCase() }) : t('pages.popups.abRunning')) : '—'), desktopOnly: true },
              { id: 'views', header: t('pages.popups.shown'), value: (row) => row.views, align: 'end', sortable: true, mobile: true },
              { id: 'conversions', header: t('pages.list.conversions'), value: (row) => row.conversions, align: 'end', sortable: true },
              { id: 'rate', header: t('pages.list.rate'), value: (row) => `${rateOf(row.conversions, row.views)}%`, align: 'end', desktopOnly: true },
            ]}
          />
        )}
      </TabPanel>
      <TabPanel tabsId="pages" id="domains" selected={tab === 'domains'}>
        <DomainsPanel initial={props.domains} pages={props.pages} brands={props.options.brands} canEdit={props.canEdit} timeZone={props.timeZone} />
      </TabPanel>
      <TabPanel tabsId="pages" id="script" selected={tab === 'script'}>
        <ScriptPanel options={props.options} />
      </TabPanel>
      {making === 'page' && <NewPage options={props.options} onClose={() => setMaking(null)} />}
      {making === 'popup' && <NewPopup options={props.options} onClose={() => setMaking(null)} />}
    </>
  );
}

/** The site script per brand: one line for the brand's own website (pop-ups and page views). */
function ScriptPanel(props: { options: PagesOptions }) {
  const { t } = useI18n();
  const sites = props.options.brands.filter((brand) => brand.siteKey);
  return (
    <div className="pages-stack pages-section">
      <p>{t('pages.script.intro')}</p>
      <ul className="pages-facts">
        <li>{t('pages.script.firstParty')}</li>
        <li>{t('pages.script.consent', { country: props.options.country })}</li>
        <li>{t('pages.script.dnt')}</li>
        <li>{t('pages.script.consentCall')}</li>
      </ul>
      {sites.length === 0 ? (
        <EmptyState title={t('pages.script.noneTitle')} text={t('pages.script.noneText')} />
      ) : (
        sites.map((brand) => <CopyField key={brand.id} label={brand.name} value={`<script src="${props.options.origin}/t/${brand.siteKey}.js" async></script>`} />)
      )}
      <CopyField label={t('pages.script.consentLabel')} value={"window.whin && window.whin('consent', true)"} />
      <Link href="/settings/website-tracking">{t('pages.script.trackingLink')}</Link>
    </div>
  );
}

function NewPage(props: { options: PagesOptions; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const first = props.options.brands[0];
  const [brandId, setBrandId] = useState(first?.id ?? '');
  const brand = props.options.brands.find((item) => item.id === brandId);
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<PageLanguage>(first?.defaultLanguage ?? 'en');
  const [template, setTemplate] = useState<PageTemplate>('lead_magnet');
  const [formId, setFormId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const forms = props.options.forms.filter((form) => form.brandId === brandId);
  const languages = [...new Set<PageLanguage>([...props.options.languages, ...(brand ? [brand.defaultLanguage] : [])])];

  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await api<PageDetail>('/v1/pages', { method: 'POST', body: { brandId, name, language, template, formId: formId || null } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    router.push(`/pages/${result.data.id}`);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('pages.list.new')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('pages.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void create()}>
            {t('pages.list.create')}
          </Button>
        </>
      }
    >
      <div className="pages-stack">
        <SelectField
          label={t('pages.list.brand')}
          required
          value={brandId}
          error={errors.brandId}
          options={props.options.brands.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(event) => {
            setBrandId(event.target.value);
            setFormId('');
            const next = props.options.brands.find((item) => item.id === event.target.value);
            if (next) setLanguage(next.defaultLanguage);
          }}
        />
        <TextField label={t('pages.list.name')} required value={name} error={errors.name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        <SelectField label={t('pages.list.language')} value={language} error={errors.language} options={languages.map((item) => ({ value: item, label: t(`pages.language.${item}` as MessageKey) }))} onChange={(event) => setLanguage(event.target.value as PageLanguage)} />
        <SelectField
          label={t('pages.list.template')}
          value={template}
          options={props.options.templates.map((item) => ({ value: item, label: t(`pages.template.${item.replace('_', '-')}` as MessageKey) }))}
          onChange={(event) => setTemplate(event.target.value as PageTemplate)}
        />
        <p className="muted">{t(`pages.templateHelp.${template.replace('_', '-')}` as MessageKey)}</p>
        <SelectField
          label={t('pages.list.form')}
          help={forms.length === 0 ? t('pages.list.noForms') : t('pages.list.formHelp')}
          value={formId}
          error={errors.formId}
          options={[{ value: '', label: t('pages.list.noForm') }, ...forms.map((form) => ({ value: form.id, label: form.name }))]}
          onChange={(event) => setFormId(event.target.value)}
        />
        <p className="muted">{t('pages.list.createHelp')}</p>
      </div>
    </Modal>
  );
}

function NewPopup(props: { options: PagesOptions; onClose: () => void }) {
  const { t } = useI18n();
  const router = useRouter();
  const first = props.options.brands[0];
  const [brandId, setBrandId] = useState(first?.id ?? '');
  const [name, setName] = useState('');
  const [language, setLanguage] = useState<PageLanguage>(first?.defaultLanguage ?? 'en');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  async function create() {
    setBusy(true);
    setProblem(null);
    const result = await api<PopupDetail>('/v1/popups', { method: 'POST', body: { brandId, name, language } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    router.push(`/pages/popups/${result.data.id}`);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('pages.popups.new')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('pages.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void create()}>
            {t('pages.popups.create')}
          </Button>
        </>
      }
    >
      <div className="pages-stack">
        <SelectField
          label={t('pages.list.brand')}
          required
          value={brandId}
          error={errors.brandId}
          options={props.options.brands.map((item) => ({ value: item.id, label: item.name }))}
          onChange={(event) => {
            setBrandId(event.target.value);
            const next = props.options.brands.find((item) => item.id === event.target.value);
            if (next) setLanguage(next.defaultLanguage);
          }}
        />
        <TextField label={t('pages.list.name')} required value={name} error={errors.name} maxLength={120} onChange={(event) => setName(event.target.value)} />
        <SelectField label={t('pages.list.language')} value={language} options={['en', 'ar', 'hi'].map((item) => ({ value: item, label: t(`pages.language.${item}` as MessageKey) }))} onChange={(event) => setLanguage(event.target.value as PageLanguage)} />
        <p className="muted">{t('pages.popups.createHelp')}</p>
      </div>
    </Modal>
  );
}
