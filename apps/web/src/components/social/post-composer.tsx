'use client';

import { Button, Card, CheckboxField, DateField, EmptyState, FactList, Modal, PageHeader, SelectField, StatusChip, TabPanel, Tabs, TextAreaField, TextField, TimeField, useToast } from '@whinora/whin-ui';
import { MessagePreview } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { type BestTimeAnswer, type Check, codePart, type ComposerOptions, finalText, type Network, ltr, POST_ICONS, POST_TONES, type SocialPost, TARGET_ICONS, TARGET_TONES, weightedLength, zonedParts, zonedToIso } from '@/lib/social';

type Variant = { text: string | null; title: string; assetIds: string[] | null };

/** Each account's own version, as saved. */
function variantsOf(post: SocialPost | null): Record<string, Variant> {
  const out: Record<string, Variant> = {};
  for (const target of post?.targets ?? []) if (target.account) out[target.account.id] = { text: target.text, title: target.title ?? '', assetIds: target.assetIds };
  return out;
}

/** The short link is made when the post is sent for approval; the preview shows its shape. */
const SAMPLE_LINK = 'https://whin.link/l/Abc1234';

/**
 * M12-02: compose once, adjust per network. The shared text, link and media; each chosen account's
 * own text, title (YouTube) and media; counts against each network's limit; the brand's checks
 * (from the API after saving); the best times; the campaign; then Save draft or Send for approval.
 * A post that is waiting, publishing or published is shown read-only with each network's result.
 */
export function PostComposer(props: { post: SocialPost | null; options: ComposerOptions; timeZone: string; campaignId?: string | null }) {
  const { t } = useI18n();
  const toast = useToast();
  const router = useRouter();
  const [post, setPost] = useState(props.post);
  const [options, setOptions] = useState(props.options);
  const [brandId, setBrandId] = useState(props.post?.brand.id ?? props.options.brandId ?? '');
  const [name, setName] = useState(props.post?.name ?? '');
  const [campaignId, setCampaignId] = useState(props.post?.campaign?.id ?? (props.campaignId && props.options.campaigns.some((campaign) => campaign.id === props.campaignId) ? props.campaignId : ''));
  const [text, setText] = useState(props.post?.text ?? '');
  const [linkUrl, setLinkUrl] = useState(props.post?.linkUrl ?? '');
  const [otherDomainOk, setOtherDomainOk] = useState(props.post?.otherDomainOk ?? false);
  const [assetIds, setAssetIds] = useState<string[]>(props.post?.assetIds ?? []);
  const [accounts, setAccounts] = useState<string[]>(props.post?.targets.map((target) => target.account?.id ?? '').filter(Boolean) ?? []);
  const [variants, setVariants] = useState<Record<string, Variant>>(() => variantsOf(props.post));
  const initialTime = props.post?.scheduledAt ? zonedParts(props.post.scheduledAt, props.timeZone) : { date: '', time: '' };
  const [date, setDate] = useState(initialTime.date);
  const [time, setTime] = useState(initialTime.time);
  const [publishNow, setPublishNow] = useState(false);
  const [tab, setTab] = useState('all');
  const [best, setBest] = useState<BestTimeAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const editable = post === null || post.can.edit;
  const networkName = (one: string) => t(`social.network.${one}` as MessageKey);
  const chosen = options.accounts.filter((account) => accounts.includes(account.id));
  const networks = useMemo(() => [...new Set(chosen.map((account) => account.network))], [chosen]);

  // A new brand: its accounts, campaigns and media.
  async function pickBrand(id: string) {
    setBrandId(id);
    setAccounts([]);
    setVariants({});
    setAssetIds([]);
    setCampaignId('');
    const result = await api<ComposerOptions>(`/v1/social/options?brandId=${id}`);
    if (result.ok) setOptions(result.data);
  }

  useEffect(() => {
    if (!brandId || networks.length === 0) return setBest(null);
    let live = true;
    void api<BestTimeAnswer>(`/v1/social/best-time?brandId=${brandId}&networks=${networks.join(',')}`).then((result) => {
      if (live && result.ok) setBest(result.data);
    });
    return () => {
      live = false;
    };
  }, [brandId, networks]);

  function body() {
    return {
      brandId,
      campaignId: campaignId || null,
      name,
      text,
      linkUrl: linkUrl || null,
      otherDomainOk,
      assetIds,
      scheduledAt: date && time ? zonedToIso(date, time, props.timeZone) : null,
      targets: accounts.map((id) => {
        const variant = variants[id];
        return { accountId: id, text: variant?.text ?? null, title: variant?.title || null, assetIds: variant?.assetIds ?? null };
      }),
    };
  }

  async function save(): Promise<SocialPost | null> {
    setBusy(true);
    setProblems({});
    setMessage(null);
    const result = post ? await api<SocialPost>(`/v1/social/posts/${post.id}`, { method: 'PUT', body: body() }) : await api<SocialPost>('/v1/social/posts', { method: 'POST', body: body() });
    setBusy(false);
    if (!result.ok) {
      setProblems(Object.fromEntries(result.problem.fields.map((field) => [field.field, field.message])));
      setMessage(result.problem.message);
      return null;
    }
    setPost(result.data);
    if (!post) router.replace(`/social/posts/${result.data.id}`);
    return result.data;
  }

  async function saveDraft() {
    const saved = await save();
    if (saved) toast.show({ tone: 'success', message: t('social.composer.saved') });
  }

  async function submit() {
    const saved = await save();
    if (!saved) return;
    setBusy(true);
    const result = await api<SocialPost>(`/v1/social/posts/${saved.id}/submit`, { method: 'POST', body: { publishNow } });
    setBusy(false);
    if (!result.ok) {
      setProblems(Object.fromEntries(result.problem.fields.map((field) => [field.field, field.message])));
      setMessage(result.problem.message);
      // The checks are on the saved post: reload it to show them per network.
      const again = await api<SocialPost>(`/v1/social/posts/${saved.id}`);
      if (again.ok) setPost(again.data);
      return;
    }
    setPost(result.data);
    toast.show({ tone: 'success', message: t('social.composer.submitted') });
    router.refresh();
  }

  async function act(action: 'cancel' | 'retry') {
    if (!post) return;
    setBusy(true);
    const result = await api<SocialPost>(`/v1/social/posts/${post.id}/${action}`, { method: 'POST' });
    setBusy(false);
    if (!result.ok) return setMessage(result.problem.message);
    setPost(result.data);
    toast.show({ tone: 'success', message: t(action === 'cancel' ? 'social.composer.cancelled' : 'social.composer.retried') });
  }

  async function remove() {
    if (!post) return;
    setBusy(true);
    const result = await api(`/v1/social/posts/${post.id}`, { method: 'DELETE' });
    setBusy(false);
    setConfirmRemove(false);
    if (!result.ok) return setMessage(result.problem.message);
    toast.show({ tone: 'success', message: t('social.composer.removed') });
    router.push('/social');
  }

  function toggleAccount(id: string, on: boolean) {
    setAccounts((now) => (on ? [...now, id] : now.filter((one) => one !== id)));
    if (!on && tab === id) setTab('all');
  }

  function applyTime(iso: string) {
    const parts = zonedParts(iso, props.timeZone);
    setDate(parts.date);
    setTime(parts.time);
    setPublishNow(false);
  }

  const brandName = options.brands.find((brand) => brand.id === brandId)?.name ?? post?.brand.name ?? '';
  const title = post ? post.name : t('social.composer.newTitle');
  const breadcrumbs = [{ label: t('social.app.title'), href: '/social' }, { label: title }];

  if (!editable && post) return <ReadOnlyPost post={post} timeZone={props.timeZone} breadcrumbs={breadcrumbs} busy={busy} message={message} onAct={(action) => void act(action)} onRemove={() => setConfirmRemove(true)} confirmRemove={confirmRemove} setConfirmRemove={setConfirmRemove} remove={() => void remove()} />;

  const tabs = [{ id: 'all', label: t('social.composer.everyNetwork') }, ...chosen.map((account) => ({ id: account.id, label: `${networkName(account.network)} · ${ltr(account.handle)}` }))];
  const activeAccount = chosen.find((account) => account.id === tab) ?? null;

  return (
    <>
      <PageHeader title={title} breadcrumbs={breadcrumbs} linkAs={Link} subtitle={post ? undefined : t('social.composer.subtitle')} actions={post ? <StatusChip tone={POST_TONES[post.status]} icon={POST_ICONS[post.status]}>{t(`social.status.${codePart(post.status)}` as MessageKey)}</StatusChip> : undefined} />
      {post?.status === 'rejected' && post.approval.reason && <p className="social-consent-banner">{t('social.composer.rejectedBecause', { name: post.approval.decidedBy ?? '', reason: post.approval.reason })}</p>}
      {post?.status === 'scheduled' && <p className="social-consent-banner">{t('social.composer.editScheduledNote')}</p>}
      <div className="social-composer">
        <div className="social-stack">
          <Card title={t('social.composer.basics')}>
            <div className="social-stack">
              {!post && options.brands.length > 1 && <SelectField label={t('social.brand')} value={brandId} required options={options.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => void pickBrand(event.target.value)} />}
              <TextField label={t('social.composer.name')} help={t('social.composer.nameHelp')} value={name} required error={problems.name} onChange={(event) => setName(event.target.value)} />
              <SelectField
                label={t('social.posts.campaign')}
                value={campaignId}
                error={problems.campaignId}
                options={[{ value: '', label: t('social.composer.noCampaign') }, ...options.campaigns.map((campaign) => ({ value: campaign.id, label: campaign.name }))]}
                onChange={(event) => setCampaignId(event.target.value)}
              />
            </div>
          </Card>
          <Card title={t('social.composer.accounts')}>
            {options.accounts.length === 0 ? (
              <EmptyState title={t('social.composer.noAccountsTitle')} text={t('social.composer.noAccountsText')} />
            ) : (
              <div className="social-accounts-pick">
                {options.accounts.map((account) => (
                  <CheckboxField
                    key={account.id}
                    label={`${networkName(account.network)} · ${ltr(account.handle)}${account.state === 'needs_reconnect' ? ` (${t('social.account.state.needs-reconnect')})` : !account.canPost ? ` (${t('social.composer.notYours')})` : ''}`}
                    checked={accounts.includes(account.id)}
                    disabled={(!account.canPost || account.state === 'needs_reconnect') && !accounts.includes(account.id)}
                    onChange={(event) => toggleAccount(account.id, event.target.checked)}
                  />
                ))}
              </div>
            )}
            {problems.targets && (
              <p role="alert" className="field-error">
                {problems.targets}
              </p>
            )}
          </Card>
          <Card title={t('social.composer.content')}>
            <Tabs id="social-variant" label={t('social.composer.versions')} items={tabs} selected={tab} onSelect={setTab} />
            <TabPanel tabsId="social-variant" id="all" selected={tab === 'all'}>
              <div className="social-stack social-section">
                <TextAreaField label={t('social.composer.text')} help={t('social.composer.textHelp')} rows={6} value={text} error={problems.text} onChange={(event) => setText(event.target.value)} />
                <TextField label={t('social.composer.link')} help={t('social.composer.linkHelp')} value={linkUrl} error={problems.linkUrl} dir="ltr" onChange={(event) => setLinkUrl(event.target.value)} />
                {linkUrl && <CheckboxField label={t('social.composer.otherDomainOk')} checked={otherDomainOk} onChange={(event) => setOtherDomainOk(event.target.checked)} />}
                <MediaPicker options={options} value={assetIds} onChange={setAssetIds} label={t('social.composer.media')} />
                <ul className="social-checks">
                  {chosen.map((account) => {
                    const own = variants[account.id]?.text;
                    const length = weightedLength(finalText(own ?? text, linkUrl ? SAMPLE_LINK : null), options.rules[account.network]);
                    const max = options.rules[account.network].maxText;
                    return (
                      <li key={account.id} className="social-count" data-over={length > max}>
                        {t('social.composer.count', { network: networkName(account.network), length: String(length), max: String(max) })}
                        {own !== null && own !== undefined ? ` · ${t('social.composer.ownText')}` : ''}
                      </li>
                    );
                  })}
                </ul>
              </div>
            </TabPanel>
            {activeAccount && (
              <TabPanel tabsId="social-variant" id={activeAccount.id} selected>
                <VariantEditor
                  key={activeAccount.id}
                  network={activeAccount.network}
                  options={options}
                  shared={{ text, assetIds }}
                  value={variants[activeAccount.id] ?? { text: null, title: '', assetIds: null }}
                  onChange={(value) => setVariants((now) => ({ ...now, [activeAccount.id]: value }))}
                  linkUrl={linkUrl}
                  checks={post?.targets.find((target) => target.account?.id === activeAccount.id)?.checks ?? null}
                  problems={problems}
                  index={accounts.indexOf(activeAccount.id)}
                />
              </TabPanel>
            )}
          </Card>
          <Card title={t('social.composer.when')}>
            <div className="social-stack">
              <div className="social-toolbar">
                <DateField label={t('social.composer.date')} value={date} error={problems.scheduledAt} disabled={publishNow} onChange={(event) => setDate(event.target.value)} />
                <TimeField label={t('social.composer.time')} value={time} disabled={publishNow} onChange={(event) => setTime(event.target.value)} />
              </div>
              <p className="social-muted">{t('social.composer.timeZone', { zone: props.timeZone })}</p>
              <CheckboxField label={t('social.composer.publishNow')} checked={publishNow} onChange={(event) => setPublishNow(event.target.checked)} />
            </div>
          </Card>
          {message && (
            <p role="alert" className="field-error">
              {message}
            </p>
          )}
          <div className="social-inline">
            <Button loading={busy} onClick={() => void saveDraft()}>
              {t('social.composer.saveDraft')}
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void submit()}>
              {t('social.composer.submit')}
            </Button>
            {post?.can.cancel && (
              <Button loading={busy} onClick={() => void act('cancel')}>
                {t('social.composer.cancelPost')}
              </Button>
            )}
            {post?.can.remove && (
              <Button variant="danger" icon="delete" onClick={() => setConfirmRemove(true)}>
                {t('social.composer.remove')}
              </Button>
            )}
          </div>
          <p className="social-muted">{t('social.composer.approvalNote')}</p>
        </div>
        <div className="social-composer-side">
          <Card title={t('social.composer.preview')}>
            {chosen.length === 0 ? (
              <p className="social-muted">{t('social.composer.previewEmpty')}</p>
            ) : (
              <div className="social-stack">
                {chosen.map((account) => {
                  const variant = variants[account.id];
                  const body = finalText(variant?.text ?? text, linkUrl ? SAMPLE_LINK : null);
                  const media = (variant?.assetIds ?? assetIds).map((id) => options.assets.find((asset) => asset.id === id)?.name).filter(Boolean);
                  return (
                    <div key={account.id} className="social-stack">
                      <p className="social-muted">
                        {networkName(account.network)} · <bdi dir="ltr">{account.handle}</bdi>
                      </p>
                      <MessagePreview
                        channel="social"
                        fields={{ body: [variant?.title, body].filter(Boolean).join('\n\n') }}
                        brandName={account.displayName || brandName}
                        language={account.language}
                        direction={account.language === 'ar' ? 'rtl' : 'ltr'}
                        labels={{ preview: t('social.composer.previewOf', { network: networkName(account.network) }), subject: '', preheader: '', from: '' }}
                      />
                      {media.length > 0 && <p className="social-muted">{t('social.composer.withMedia', { names: media.join(', ') })}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
          <Card title={t('social.best.title')}>
            {!best ? (
              <p className="social-muted">{t('social.best.empty')}</p>
            ) : (
              <ul className="social-best">
                {best.items.map((item) => (
                  <li key={item.network}>
                    <span>
                      <strong>{networkName(item.network)}</strong>
                      <br />
                      <span className="social-muted">{item.source === 'brand_history' ? t('social.best.fromHistory', { n: String(item.basedOn), days: String(best.historyDays) }) : t('social.best.fromCountry', { country: best.country })}</span>
                    </span>
                    {item.next[0] && editable && (
                      <Button size="sm" onClick={() => applyTime(item.next[0]!)}>
                        {t('social.best.use', { time: formatDateTime(t, item.next[0], props.timeZone) })}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
      <RemoveModal open={confirmRemove} onClose={() => setConfirmRemove(false)} onConfirm={() => void remove()} busy={busy} />
    </>
  );
}

function RemoveModal(props: { open: boolean; onClose: () => void; onConfirm: () => void; busy: boolean }) {
  const { t } = useI18n();
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={t('social.composer.removeTitle')}
      footer={
        <>
          <Button onClick={props.onClose}>{t('social.cancel')}</Button>
          <Button variant="danger" loading={props.busy} onClick={props.onConfirm}>
            {t('social.composer.remove')}
          </Button>
        </>
      }
    >
      <p>{t('social.composer.removeText')}</p>
    </Modal>
  );
}

function MediaPicker(props: { options: ComposerOptions; value: string[]; onChange: (ids: string[]) => void; label: string; filter?: (asset: ComposerOptions['assets'][number]) => boolean }) {
  const { t } = useI18n();
  const assets = props.options.assets.filter(props.filter ?? (() => true));
  return (
    <fieldset className="fieldset">
      <legend>{props.label}</legend>
      {assets.length === 0 ? (
        <p className="social-muted">{t('social.composer.noMedia')}</p>
      ) : (
        <div className="social-media-pick">
          {assets.map((asset) => (
            <CheckboxField
              key={asset.id}
              label={`${asset.name} (${t(`social.media.${asset.kind}` as MessageKey)})`}
              checked={props.value.includes(asset.id)}
              onChange={(event) => props.onChange(event.target.checked ? [...props.value, asset.id] : props.value.filter((id) => id !== asset.id))}
            />
          ))}
        </div>
      )}
      <p className="social-muted">
        <Link href="/content/assets">{t('social.composer.openLibrary')}</Link>
      </p>
    </fieldset>
  );
}

/** One account's version: its own text (or the shared one), YouTube's title, its own media, the checks. */
function VariantEditor(props: { network: Network; options: ComposerOptions; shared: { text: string; assetIds: string[] }; value: Variant; onChange: (value: Variant) => void; linkUrl: string; checks: Check[] | null; problems: Record<string, string>; index: number }) {
  const { t } = useI18n();
  const rules = props.options.rules[props.network];
  const own = props.value.text !== null;
  const shown = props.value.text ?? props.shared.text;
  const length = weightedLength(finalText(shown, props.linkUrl ? SAMPLE_LINK : null), rules);
  const prefix = `targets.${props.index}`;
  return (
    <div className="social-stack social-section">
      <ul className="social-checks">
        <li className="social-muted">{t(`social.rules.${props.network}` as MessageKey)}</li>
      </ul>
      {rules.titleMax !== null && <TextField label={t('social.composer.title')} help={t('social.composer.titleHelp', { max: String(rules.titleMax) })} value={props.value.title} error={props.problems[`${prefix}.title`]} required onChange={(event) => props.onChange({ ...props.value, title: event.target.value })} />}
      <CheckboxField label={t('social.composer.useOwnText')} checked={own} onChange={(event) => props.onChange({ ...props.value, text: event.target.checked ? props.shared.text : null })} />
      <TextAreaField label={t('social.composer.text')} rows={6} value={shown} disabled={!own} error={props.problems[`${prefix}.text`]} onChange={(event) => props.onChange({ ...props.value, text: event.target.value })} />
      <p className="social-count" data-over={length > rules.maxText}>
        {t('social.composer.countOne', { length: String(length), max: String(rules.maxText) })}
      </p>
      <CheckboxField label={t('social.composer.useOwnMedia')} checked={props.value.assetIds !== null} onChange={(event) => props.onChange({ ...props.value, assetIds: event.target.checked ? props.shared.assetIds : null })} />
      {props.value.assetIds !== null && <MediaPicker options={props.options} value={props.value.assetIds} onChange={(ids) => props.onChange({ ...props.value, assetIds: ids })} label={t('social.composer.ownMedia')} filter={(asset) => (rules.needsVideo ? asset.kind === 'video' : true)} />}
      {props.checks && props.checks.length > 0 && <Checks checks={props.checks} />}
    </div>
  );
}

function Checks(props: { checks: Check[] }) {
  const { t } = useI18n();
  return (
    <ul className="social-checks" aria-label={t('social.composer.checks')}>
      {props.checks.map((check, index) => (
        <li key={`${check.code}-${index}`}>
          <StatusChip tone={check.severity === 'block' ? 'error' : 'warning'}>{check.source === 'brand' ? t('social.check.brand', { term: check.term ?? '' }) : t(`social.check.${codePart(check.code)}` as MessageKey, Object.fromEntries(Object.entries(check.params ?? {}).map(([key, value]) => [key, String(value)])))}</StatusChip>
        </li>
      ))}
    </ul>
  );
}

/** Waiting, scheduled-and-locked, publishing, published, failed or cancelled: each network's result. */
function ReadOnlyPost(props: {
  post: SocialPost;
  timeZone: string;
  breadcrumbs: { label: string; href?: string }[];
  busy: boolean;
  message: string | null;
  onAct: (action: 'cancel' | 'retry') => void;
  onRemove: () => void;
  confirmRemove: boolean;
  setConfirmRemove: (open: boolean) => void;
  remove: () => void;
}) {
  const { t } = useI18n();
  const { post } = props;
  const when = (iso: string | null) => (iso ? formatDateTime(t, iso, props.timeZone) : '');
  const networkName = (one: string) => t(`social.network.${one}` as MessageKey);
  return (
    <>
      <PageHeader title={post.name} breadcrumbs={props.breadcrumbs} linkAs={Link} actions={<StatusChip tone={POST_TONES[post.status]} icon={POST_ICONS[post.status]}>{t(`social.status.${codePart(post.status)}` as MessageKey)}</StatusChip>} />
      <div className="social-stack">
        <Card title={t('social.composer.basics')}>
          <FactList
            facts={[
              { id: 'brand', label: t('social.brand'), value: post.brand.name },
              { id: 'campaign', label: t('social.posts.campaign'), value: post.campaign ? <Link href={`/campaigns/${post.campaign.id}`}><bdi>{post.campaign.name}</bdi></Link> : t('social.composer.noCampaign') },
              { id: 'when', label: t('social.posts.when'), value: post.publishedAt ? when(post.publishedAt) : post.scheduledAt ? when(post.scheduledAt) : t('social.composer.asSoonAsApproved') },
              { id: 'submitted', label: t('social.composer.submittedBy'), value: post.approval.submittedBy ? t('social.composer.byOn', { name: post.approval.submittedBy, date: when(post.approval.submittedAt) }) : '' },
              { id: 'decided', label: t('social.composer.decidedBy'), value: post.approval.decidedBy ? t('social.composer.byOn', { name: post.approval.decidedBy, date: when(post.approval.decidedAt) }) : '' },
            ]}
          />
          {!post.can.edit && ['draft', 'rejected', 'scheduled'].includes(post.status) && <p className="social-muted">{t('social.composer.notYoursNote')}</p>}
          {post.status === 'awaiting_approval' && (
            <p className="social-muted">
              {t('social.composer.waitingNote')} {post.approval.inboxRequestId && <Link href={`/inbox/${post.approval.inboxRequestId}`}>{t('social.composer.openRequest')}</Link>}
            </p>
          )}
        </Card>
        {post.targets.map((target) => (
          <Card key={target.id} title={`${networkName(target.network)} · ${target.account ? ltr(target.account.handle) : ''}`} actions={<StatusChip tone={TARGET_TONES[target.status]} icon={TARGET_ICONS[target.status]}>{t(`social.target.${target.status}` as MessageKey)}</StatusChip>}>
            <div className="social-stack">
              {target.title && <p>
                  <strong>{target.title}</strong>
                </p>}
              <p className="social-pre" dir={target.account?.language === 'ar' ? 'rtl' : 'auto'}>
                {target.finalText}
              </p>
              {target.media.length > 0 && <p className="social-muted">{t('social.composer.withMedia', { names: target.media.map((media) => media.name).join(', ') })}</p>}
              <FactList
                facts={[
                  { id: 'short', label: t('social.composer.shortLink'), value: target.shortUrl ? <bdi dir="ltr">{target.shortUrl}</bdi> : '' },
                  { id: 'url', label: t('social.composer.postUrl'), value: target.externalUrl ? <a href={target.externalUrl} target="_blank" rel="noreferrer"><bdi dir="ltr">{target.externalUrl}</bdi></a> : '' },
                  { id: 'published', label: t('social.composer.publishedAt'), value: when(target.publishedAt) },
                  { id: 'numbers', label: t('social.composer.numbers'), value: target.reach !== null ? t('social.composer.reach', { reach: String(target.reach), engagement: String(target.engagement ?? 0) }) : '' },
                  { id: 'tries', label: t('social.composer.tries'), value: target.attempts > 0 ? String(target.attempts) : '' },
                  { id: 'next', label: t('social.composer.nextTry'), value: when(target.nextAttemptAt) },
                  { id: 'error', label: t('social.composer.lastError'), value: target.lastError ? t(`social.error.${codePart(target.lastError)}` as MessageKey) : '' },
                ]}
              />
              {target.checks && target.checks.length > 0 && <Checks checks={target.checks} />}
            </div>
          </Card>
        ))}
        {props.message && (
          <p role="alert" className="field-error">
            {props.message}
          </p>
        )}
        <div className="social-inline">
          {post.can.retry && (
            <Button variant="primary" icon="refresh" loading={props.busy} onClick={() => props.onAct('retry')}>
              {t('social.composer.retry')}
            </Button>
          )}
          {post.can.cancel && (
            <Button loading={props.busy} onClick={() => props.onAct('cancel')}>
              {t('social.composer.cancelPost')}
            </Button>
          )}
          {post.can.remove && (
            <Button variant="danger" icon="delete" onClick={props.onRemove}>
              {t('social.composer.remove')}
            </Button>
          )}
        </div>
      </div>
      <RemoveModal open={props.confirmRemove} onClose={() => props.setConfirmRemove(false)} onConfirm={props.remove} busy={props.busy} />
    </>
  );
}
