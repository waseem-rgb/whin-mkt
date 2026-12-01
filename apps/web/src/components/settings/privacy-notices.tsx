'use client';

import { Button, Card, DataGrid, DateField, EmptyState, type GridColumn, type MenuItem, Modal, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { type FormEvent, useState } from 'react';
import { formatDate } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { directionOf, LANGUAGE_NAMES, LOCALES, type Locale } from '@/i18n/locale-basics';
import { api, fieldErrors } from '@/lib/api-client';
import { type NoticesOverview, type NoticeVersion, type OlderConsent, purposeKey } from '@/lib/contacts';

/** A notice's text: blank lines make paragraphs, "- " lines make lists (no HTML from the text). */
export function NoticeBody(props: { body: string }) {
  const blocks = props.body.split(/\n\s*\n/).map((block) => block.split('\n'));
  return (
    <div className="notice-body">
      {blocks.map((lines, index) =>
        lines.every((line) => line.trim().startsWith('- ')) ? (
          <ul key={index}>
            {lines.map((line, item) => (
              <li key={item}>{line.trim().slice(2)}</li>
            ))}
          </ul>
        ) : (
          <div key={index} className="notice-paragraph">
            {lines.map((line, item) =>
              line.trim().startsWith('- ') ? (
                <ul key={item}>
                  <li>{line.trim().slice(2)}</li>
                </ul>
              ) : (
                <p key={item}>{line}</p>
              ),
            )}
          </div>
        ),
      )}
    </div>
  );
}

const languageList = (languages: Locale[]) => languages.map((language) => LANGUAGE_NAMES[language]).join(', ');

/**
 * Settings → Privacy notices (M01-04): versions per language with their effective dates, new
 * drafts, publish (with a warning for required languages still missing), preview, the public link
 * and the contacts who consented under an older version.
 */
export function PrivacyNotices(props: { overview: NoticesOverview; older: OlderConsent[]; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [overview, setOverview] = useState(props.overview);
  const [editing, setEditing] = useState<NoticeVersion | 'new' | null>(null);
  const [previewing, setPreviewing] = useState<NoticeVersion | null>(null);
  const [publishing, setPublishing] = useState<NoticeVersion | null>(null);
  const [busy, setBusy] = useState(false);

  async function reload() {
    const result = await api<NoticesOverview>('/v1/notices');
    if (result.ok) setOverview(result.data);
  }

  async function publish() {
    if (!publishing) return;
    setBusy(true);
    const result = await api<{ version: NoticeVersion; missingLanguages: Locale[] }>(`/v1/notices/${publishing.id}/publish`, { method: 'POST', body: {} });
    setBusy(false);
    setPublishing(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message || t('notices.saveFailed') });
    const values = { language: LANGUAGE_NAMES[result.data.version.language], version: result.data.version.version };
    toast.show(
      result.data.missingLanguages.length
        ? { tone: 'warning', message: t('notices.publishedMissing', { ...values, languages: languageList(result.data.missingLanguages) }) }
        : { tone: 'success', message: t('notices.publishedToast', values) },
    );
    await reload();
  }

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      toast.show({ tone: 'success', message: t('notices.copied') });
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  }

  const statusOf = (version: NoticeVersion) =>
    version.status === 'draft' ? (
      <StatusChip tone="neutral">{t('notices.status.draft')}</StatusChip>
    ) : version.current ? (
      <StatusChip tone="success">{t('notices.status.current')}</StatusChip>
    ) : overview.items.some((other) => other.language === version.language && other.current && other.version > version.version) ? (
      <StatusChip tone="neutral">{t('notices.status.older')}</StatusChip>
    ) : (
      <StatusChip tone="info">{t('notices.status.scheduled')}</StatusChip>
    );

  const columns: GridColumn<NoticeVersion>[] = [
    { id: 'language', header: t('notices.col.language'), value: (row) => LANGUAGE_NAMES[row.language], render: (row) => <span lang={row.language}>{LANGUAGE_NAMES[row.language]}</span>, mobile: 'title' },
    { id: 'version', header: t('notices.col.version'), value: (row) => t('notices.versionText', { version: row.version }), mobile: 'subtitle' },
    { id: 'title', header: t('notices.col.title'), value: (row) => row.title, render: (row) => <bdi lang={row.language}>{row.title}</bdi>, desktopOnly: true },
    { id: 'effective', header: t('notices.col.effective'), value: (row) => formatDate(t, `${row.effectiveFrom}T12:00:00Z`, 'UTC'), mobile: true },
    { id: 'status', header: t('notices.col.status'), value: (row) => row.status, render: statusOf, mobile: true },
  ];
  const rowActions = (row: NoticeVersion): MenuItem[] => [
    { id: 'preview', label: t('notices.preview'), icon: 'view', onSelect: () => setPreviewing(row) },
    ...(props.canEdit && row.status === 'draft'
      ? [
          { id: 'edit', label: t('notices.edit'), icon: 'edit' as const, onSelect: () => setEditing(row) },
          { id: 'publish', label: t('notices.publish'), icon: 'submit' as const, onSelect: () => setPublishing(row) },
        ]
      : []),
    ...(row.current ? [{ id: 'public', label: t('notices.openPublic'), icon: 'external' as const, href: overview.publicUrls[row.language] }] : []),
  ];

  return (
    <>
      <Card
        title={t('notices.title')}
        icon="document"
        actions={
          props.canEdit && (
            <Button icon="add" variant="primary" onClick={() => setEditing('new')}>
              {t('notices.newVersion')}
            </Button>
          )
        }
      >
        <p className="muted settings-note">{props.canEdit ? t('notices.intro') : t('notices.readOnly')}</p>
        <p className="settings-note">{t('notices.required', { languages: languageList(overview.requiredLanguages) })}</p>
        {overview.missingLanguages.length > 0 ? (
          <p className="notice-warning" role="status">
            <StatusChip tone="warning">{t('notices.missing', { languages: languageList(overview.missingLanguages) })}</StatusChip>
          </p>
        ) : (
          <p className="notice-ok">
            <StatusChip tone="success">{t('notices.allGood')}</StatusChip>
          </p>
        )}
        {overview.items.length === 0 ? (
          <EmptyState icon="document" title={t('notices.emptyTitle')} text={t('notices.emptyText')} />
        ) : (
          <DataGrid label={t('notices.title')} columns={columns} rows={overview.items} rowKey={(row) => row.id} rowLabel={(row) => `${LANGUAGE_NAMES[row.language]} ${t('notices.versionText', { version: row.version })}`} rowActions={rowActions} />
        )}
        <ul className="notice-links">
          {LOCALES.filter((language) => overview.items.some((item) => item.language === language && item.current)).map((language) => (
            <li key={language}>
              <span>
                <strong>{t('notices.publicLink')}</strong> · <span lang={language}>{LANGUAGE_NAMES[language]}</span>
              </span>
              <code dir="ltr">{overview.publicUrls[language]}</code>
              <Button size="sm" icon="copy" onClick={() => void copy(overview.publicUrls[language])}>
                {t('notices.copyLink')}
              </Button>
            </li>
          ))}
        </ul>
      </Card>
      <Card title={t('notices.older.title')}>
        <p className="muted settings-note">{t('notices.older.intro')}</p>
        {props.older.length === 0 ? (
          <EmptyState icon="success" title={t('notices.older.emptyTitle')} text={t('notices.older.emptyText')} />
        ) : (
          <DataGrid
            label={t('notices.older.title')}
            rows={props.older}
            rowKey={(row) => `${row.contactId}-${row.purpose}`}
            rowLabel={(row) => row.displayName}
            columns={[
              {
                id: 'contact',
                header: t('notices.older.col.contact'),
                value: (row) => row.displayName,
                render: (row) => (
                  <Link href={`/audience/${row.contactId}`}>
                    <bdi>{row.displayName}</bdi>
                  </Link>
                ),
                mobile: 'title',
              },
              { id: 'purpose', header: t('notices.older.col.purpose'), value: (row) => t(purposeKey(row.purpose)), mobile: 'subtitle' },
              { id: 'consented', header: t('notices.older.col.consented'), value: (row) => `${LANGUAGE_NAMES[row.language]} ${t('notices.versionText', { version: row.consentedVersion })}`, mobile: true },
              { id: 'current', header: t('notices.older.col.current'), value: (row) => t('notices.versionText', { version: row.currentVersion }), mobile: true },
              { id: 'when', header: t('notices.older.col.when'), value: (row) => formatDate(t, row.occurredAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
      </Card>
      {editing && (
        <NoticeSheet
          version={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast.show({ tone: 'success', message: t('notices.savedToast') });
            void reload();
          }}
        />
      )}
      <Modal
        open={previewing !== null}
        onClose={() => setPreviewing(null)}
        title={previewing ? `${previewing.title} · ${t('notices.versionText', { version: previewing.version })}` : ''}
        footer={<Button onClick={() => setPreviewing(null)}>{t('notices.close')}</Button>}
      >
        {previewing && (
          <div lang={previewing.language} dir={directionOf(previewing.language)}>
            <NoticeBody body={previewing.body} />
          </div>
        )}
      </Modal>
      <Modal
        open={publishing !== null}
        onClose={() => setPublishing(null)}
        title={publishing ? t('notices.publishTitle', { language: LANGUAGE_NAMES[publishing.language], version: publishing.version }) : ''}
        description={publishing ? t('notices.publishText', { date: formatDate(t, `${publishing.effectiveFrom}T12:00:00Z`, 'UTC') }) : undefined}
        footer={
          <>
            <Button onClick={() => setPublishing(null)}>{t('notices.cancel')}</Button>
            <Button variant="primary" loading={busy} onClick={() => void publish()}>
              {t('notices.publish')}
            </Button>
          </>
        }
      />
    </>
  );
}

function NoticeSheet(props: { version: NoticeVersion | null; onClose: () => void; onSaved: () => void }) {
  const { t } = useI18n();
  const current = props.version;
  const [language, setLanguage] = useState<Locale>(current?.language ?? 'en');
  const [title, setTitle] = useState(current?.title ?? '');
  const [body, setBody] = useState(current?.body ?? '');
  const [effectiveFrom, setEffectiveFrom] = useState(current?.effectiveFrom ?? new Date().toISOString().slice(0, 10));
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState(false);
  const dirty = title !== (current?.title ?? '') || body !== (current?.body ?? '');

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    setBusy(true);
    const result = current
      ? await api(`/v1/notices/${current.id}`, { method: 'PATCH', body: { title, body, effectiveFrom } })
      : await api('/v1/notices', { method: 'POST', body: { language, title, body, effectiveFrom } });
    setBusy(false);
    if (!result.ok) return setErrors(fieldErrors(result.problem));
    props.onSaved();
  }

  return (
    <SideSheet
      open
      size="lg"
      dirty={dirty}
      onClose={props.onClose}
      title={current ? t('notices.editTitle', { language: LANGUAGE_NAMES[current.language], version: current.version }) : t('notices.newTitle')}
      footer={(requestClose) => (
        <>
          <Button onClick={requestClose}>{t('notices.cancel')}</Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {t('notices.saveDraft')}
          </Button>
        </>
      )}
    >
      <form className="settings-sheet-form" noValidate onSubmit={(event) => void submit(event)}>
        <SelectField
          label={t('notices.field.language')}
          value={language}
          disabled={Boolean(current)}
          error={errors.language}
          options={LOCALES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
          onChange={(e) => setLanguage(e.target.value as Locale)}
        />
        <TextField lang={language} dir={directionOf(language)} label={t('notices.field.title')} value={title} required maxLength={200} error={errors.title} onChange={(e) => setTitle(e.target.value)} />
        <TextAreaField
          lang={language}
          dir={directionOf(language)}
          rows={14}
          label={t('notices.field.body')}
          help={t('notices.field.bodyHelp')}
          value={body}
          required
          error={errors.body}
          onChange={(e) => setBody(e.target.value)}
        />
        <DateField label={t('notices.field.effectiveFrom')} value={effectiveFrom} required error={errors.effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} />
      </form>
    </SideSheet>
  );
}
