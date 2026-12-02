'use client';

import { Button, Card, Chip, FactList, Modal, PageHeader, SelectField, StatusChip, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors } from '@/lib/api-client';
import { type AltText, ASSET_TONE, type AssetDetail, type Folder, fileSize, fileUrl, folderTree, kindKey, type Lang, LANGS, variantKey } from '@/lib/content';
import { ContentNav } from './content-nav';

type Suggestion = {
  id: string;
  agent: string;
  agentName: string;
  proposed: AltText;
  confidence: string;
  reasons: { code: string }[];
  status: 'proposed' | 'accepted' | 'changed' | 'dismissed' | 'undone';
  finalValue: AltText | null;
  undoSecondsLeft: number;
};

/**
 * M05-02: AI alt text in English, Arabic and Hindi (the Content agent): the chip shows the three
 * texts, the confidence and why; Accept saves them, Change lets the person edit them first, Dismiss
 * drops them; Undo for 30 seconds puts back what was there.
 */
export function AltTextSuggestion(props: { assetId: string; canEdit: boolean; onChanged: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<AltText | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const load = useCallback(async () => {
    const result = await api<{ items: Suggestion[] }>(`/v1/ai/suggestions?targetType=asset_alt_text&targetId=${encodeURIComponent(props.assetId)}`);
    if (result.ok) setSuggestion(result.data.items[0] ?? null);
  }, [props.assetId]);

  useEffect(() => {
    if (props.canEdit) void load();
  }, [load, props.canEdit]);

  async function call(path: string, body: Record<string, unknown> = {}): Promise<Suggestion | null> {
    setBusy(true);
    setProblem(null);
    const result = await api<Suggestion>(path, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem.message || t('content.loadFailed'));
      return null;
    }
    return result.data;
  }

  async function decide(action: 'accept' | 'dismiss' | 'undo' | 'change', value?: AltText) {
    if (!suggestion) return;
    const decided = await call(`/v1/ai/suggestions/${suggestion.id}/${action}`, value ? { value } : {});
    if (!decided) return;
    setEditing(null);
    if (decided.status === 'dismissed' || decided.status === 'undone') {
      setSuggestion(null);
      toast.show({ tone: 'info', message: t(decided.status === 'dismissed' ? 'content.alt.dismissed' : 'content.alt.undone') });
    } else setSuggestion(decided);
    if (decided.status !== 'dismissed') props.onChanged();
  }

  if (!props.canEdit) return null;
  const labels = {
    level: { high: t('content.alt.level.high'), medium: t('content.alt.level.medium'), low: t('content.alt.level.low') },
    why: t('content.alt.why'),
    accept: t('content.alt.accept'),
    change: t('content.alt.change'),
    dismiss: t('content.alt.dismiss'),
    accepted: t('content.alt.accepted'),
    undoFor: (seconds: number) => t('content.alt.undoFor', { seconds }),
  };
  const shown = suggestion && (suggestion.status === 'proposed' || suggestion.undoSecondsLeft > 0);
  const value = suggestion ? (suggestion.status === 'proposed' ? suggestion.proposed : (suggestion.finalValue ?? suggestion.proposed)) : {};

  return (
    <div className="content-alt-ai">
      {shown ? (
        <AiChip
          title={t('content.alt.chipTitle')}
          confidence={suggestion.confidence}
          reasons={suggestion.reasons.map((reason) => t(`content.alt.reason.${reason.code}` as MessageKey))}
          labels={labels}
          state={suggestion.status === 'proposed' ? 'open' : 'accepted'}
          busy={busy}
          undoSeconds={suggestion.status === 'proposed' ? 30 : suggestion.undoSecondsLeft}
          onAccept={editing === null ? () => void decide('accept') : undefined}
          onChange={() => setEditing({ ...value })}
          onDismiss={() => void decide('dismiss')}
          onUndo={() => void decide('undo')}
        >
          <dl className="content-alt-proposed">
            {LANGS.filter((lang) => value[lang]).map((lang) => (
              <div key={lang}>
                <dt>{t(`content.lang.${lang}` as MessageKey)}</dt>
                <dd lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
                  {value[lang]}
                </dd>
              </div>
            ))}
          </dl>
        </AiChip>
      ) : (
        <Button icon="ai" onClick={() => void call(`/v1/assets/${props.assetId}/alt-text/suggest`).then((made) => made && setSuggestion(made))} loading={busy}>
          {t('content.alt.suggest')}
        </Button>
      )}
      {editing && suggestion?.status === 'proposed' && (
        <div className="content-form">
          {LANGS.map((lang) => (
            <TextField key={lang} label={t(`content.lang.${lang}` as MessageKey)} lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'} maxLength={250} value={editing[lang] ?? ''} onChange={(event) => setEditing({ ...editing, [lang]: event.target.value })} />
          ))}
          <div className="content-actions">
            <Button variant="primary" size="sm" onClick={() => void decide('change', editing)} loading={busy}>
              {t('content.alt.saveChange')}
            </Button>
            <Button size="sm" onClick={() => setEditing(null)} disabled={busy}>
              {t('content.cancel')}
            </Button>
          </div>
        </div>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}

/** M05-02: one asset — preview, details, alt text (with the AI chip), sizes per channel, "Used in". */
export function AssetDetailView(props: { asset: AssetDetail; folders: Folder[]; brands: { id: string; name: string }[]; brandScoped: boolean; timeZone: string }) {
  const { t } = useI18n();
  const router = useRouter();
  const toast = useToast();
  const a = props.asset;
  const editable = a.canEdit && a.status === 'active';
  const [form, setForm] = useState({ name: a.name, tags: a.tags.join(', '), brandId: a.brandId ?? '', folderId: a.folderId ?? '' });
  const [alt, setAlt] = useState<AltText>(a.altText);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const preview = a.renditions.find((file) => file.variant === 'email') ?? a.renditions.find((file) => file.variant === 'thumb');

  async function patch(body: Record<string, unknown>, done: string) {
    setBusy(true);
    const result = await api<AssetDetail>(`/v1/assets/${a.id}`, { method: 'PATCH', body });
    setBusy(false);
    if (!result.ok) {
      setErrors(fieldErrors(result.problem));
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setErrors({});
    toast.show({ tone: 'success', message: done });
    router.refresh();
  }

  async function act(path: string, method: 'POST' | 'DELETE', done: string) {
    setBusy(true);
    const result = await api(path, { method });
    setBusy(false);
    setConfirm(false);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    toast.show({ tone: 'success', message: done });
    if (method === 'DELETE') router.push('/content');
    else router.refresh();
  }

  return (
    <>
      <PageHeader
        linkAs={Link}
        title={a.name}
        breadcrumbs={[{ label: t('content.title'), href: '/content' }, { label: a.name }]}
        actions={
          <div className="content-actions">
            <StatusChip tone={ASSET_TONE[a.status]}>{t(`content.status.${a.status}` as MessageKey)}</StatusChip>
            <a className="btn btn-outline" href={fileUrl(`/v1/assets/${a.id}/file?variant=original`)} download>
              {t('content.download')}
            </a>
            {a.canEdit &&
              (a.status === 'active' ? (
                <Button disabled={busy} onClick={() => void act(`/v1/assets/${a.id}/archive`, 'POST', t('content.archived'))}>
                  {t('content.archive')}
                </Button>
              ) : (
                <Button disabled={busy} onClick={() => void act(`/v1/assets/${a.id}/restore`, 'POST', t('content.restored'))}>
                  {t('content.restore')}
                </Button>
              ))}
            {a.canEdit && (
              <Button variant="danger" icon="delete" disabled={busy || !a.canDelete} title={a.canDelete ? undefined : t('content.deleteBlocked')} onClick={() => setConfirm(true)}>
                {t('content.delete')}
              </Button>
            )}
          </div>
        }
      />
      <ContentNav />
      {a.canEdit && !a.canDelete && <p className="content-muted content-note">{t('content.deleteBlocked')}</p>}
      <div className="content-detail">
        <Card title={t('content.preview')} className="content-preview">
          {preview ? <img src={fileUrl(`${preview.url}&inline=1`)} alt={alt.en ?? ''} /> : <p className="content-muted">{t('content.noPreview')}</p>}
          {a.colours.length > 0 && (
            <ul className="content-swatches" aria-label={t('content.colours')}>
              {a.colours.map((colour) => (
                <li key={colour}>
                  <span className="content-swatch" style={{ background: colour }} aria-hidden="true" />
                  <bdi dir="ltr">{colour}</bdi>
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card title={t('content.details')}>
          <FactList
            facts={[
              { id: 'file', label: t('content.fact.file'), value: <bdi>{a.fileName}</bdi> },
              { id: 'kind', label: t('content.fact.kind'), value: t(kindKey(a.kind)) },
              { id: 'size', label: t('content.fact.size'), value: <bdi dir="ltr">{`${a.width && a.height ? `${a.width} × ${a.height} · ` : ''}${fileSize(a.size)}`}</bdi> },
              { id: 'by', label: t('content.fact.uploaded'), value: `${a.createdBy} · ${formatDateTime(t, a.createdAt, props.timeZone)}` },
            ]}
          />
          {editable ? (
            <div className="content-form">
              <TextField label={t('content.field.name')} value={form.name} maxLength={120} required error={errors.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
              <TextField label={t('content.field.tags')} help={t('content.field.tagsHelp')} value={form.tags} error={errors.tags} onChange={(event) => setForm({ ...form, tags: event.target.value })} />
              <SelectField
                label={t('content.field.brand')}
                value={form.brandId}
                error={errors.brandId}
                help={a.usageCount > 0 ? t('content.brandLocked') : undefined}
                disabled={a.usageCount > 0}
                options={[...(props.brandScoped ? [] : [{ value: '', label: t('content.allBrands') }]), ...props.brands.map((brand) => ({ value: brand.id, label: brand.name }))]}
                onChange={(event) => setForm({ ...form, brandId: event.target.value })}
              />
              <SelectField
                label={t('content.field.folder')}
                value={form.folderId}
                error={errors.folderId}
                options={[{ value: '', label: t('content.folder.none') }, ...folderTree(props.folders).map(({ folder, depth }) => ({ value: folder.id, label: `${'— '.repeat(depth)}${folder.name}` }))]}
                onChange={(event) => setForm({ ...form, folderId: event.target.value })}
              />
              <div className="content-actions">
                <Button
                  variant="primary"
                  loading={busy}
                  onClick={() =>
                    void patch(
                      {
                        name: form.name,
                        tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
                        folderId: form.folderId || null,
                        ...(a.usageCount === 0 && { brandId: form.brandId || null }),
                      },
                      t('content.saved'),
                    )
                  }
                >
                  {t('content.save')}
                </Button>
              </div>
            </div>
          ) : (
            <div className="content-chips">
              {a.tags.map((tag) => (
                <Chip key={tag}>{tag}</Chip>
              ))}
            </div>
          )}
        </Card>
        {a.kind === 'image' && (
          <Card title={t('content.alt.title')} icon="ai">
            <p className="content-muted">{t('content.alt.intro')}</p>
            <AltTextSuggestion assetId={a.id} canEdit={editable} onChanged={() => router.refresh()} />
            <div className="content-form">
              {LANGS.map((lang: Lang) => (
                <TextField
                  key={lang}
                  label={t(`content.lang.${lang}` as MessageKey)}
                  lang={lang}
                  dir={lang === 'ar' ? 'rtl' : 'ltr'}
                  maxLength={250}
                  readOnly={!editable}
                  value={alt[lang] ?? ''}
                  error={errors.altText}
                  onChange={(event) => setAlt({ ...alt, [lang]: event.target.value })}
                />
              ))}
              {editable && (
                <div className="content-actions">
                  <Button loading={busy} onClick={() => void patch({ altText: alt }, t('content.alt.saved'))}>
                    {t('content.alt.save')}
                  </Button>
                </div>
              )}
            </div>
          </Card>
        )}
        <Card title={t('content.renditions')}>
          {a.renditions.length <= 1 ? (
            <p className="content-muted">{t('content.renditionsNone')}</p>
          ) : (
            <>
              <p className="content-muted">{t('content.renditionsIntro')}</p>
              <ul className="content-list">
                {a.renditions.map((file) => (
                  <li key={file.variant}>
                    <span>
                      <strong>{t(variantKey(file.variant))}</strong> · <bdi dir="ltr">{`${file.width ?? '–'} × ${file.height ?? '–'} · ${fileSize(file.size)}`}</bdi>
                    </span>
                    <a href={fileUrl(file.url)} download>
                      {t('content.download')}
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
        <Card title={t('content.usage')}>
          {a.usage.length === 0 ? (
            <p className="content-muted">{t('content.usageNone')}</p>
          ) : (
            <ul className="content-list">
              {a.usage.map((use) => (
                <li key={`${use.type}-${use.id}-${use.slot}`}>
                  <span>
                    {t(`content.usageType.${use.type.replace(/_/g, '-')}` as MessageKey)}
                    {use.type === 'brand_kit' ? ` · ${t(`content.slot.${use.slot.replace(/_/g, '-')}` as MessageKey)}` : ''}
                  </span>
                  {use.href && use.label ? (
                    <Link href={use.href}>
                      <bdi>{use.label}</bdi>
                    </Link>
                  ) : (
                    <span className="content-muted">{t('content.usageHidden')}</span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Modal
        open={confirm}
        onClose={() => setConfirm(false)}
        title={t('content.deleteTitle')}
        footer={
          <>
            <Button onClick={() => setConfirm(false)}>{t('content.cancel')}</Button>
            <Button variant="danger" disabled={busy} onClick={() => void act(`/v1/assets/${a.id}`, 'DELETE', t('content.deleted'))}>
              {t('content.delete')}
            </Button>
          </>
        }
      >
        <p>{t('content.deleteText', { name: a.name })}</p>
      </Modal>
    </>
  );
}
