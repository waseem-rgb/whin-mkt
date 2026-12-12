'use client';

import { Button, Card, CheckboxField, Fieldset, Modal, SelectField, StatusChip, SupportBanner, TextField, useToast } from '@whinora/whin-ui';
import { useEffect, useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import { type AutoHandoff, type AutoReplyRules, BASES, type LeadSource, listFrom, type OwnerRule, type PipelineSettings as Settings, REPLY_CHANNELS, WIRED_SOURCES, keyPart } from '@/lib/leads';
import { useSourceLabel } from './lead-bits';

const STAGES = ['new', 'mql', 'sql'] as const;
const HANDOFF_FIELDS = ['source', 'brand', 'consent_basis', 'country'] as const;
const KINDS = ['webhook', 'zapier', 'make'] as const;

/** A number box's text → hours, or undefined when empty. */
const hours = (text: string) => (text.trim() === '' ? undefined : Number(text));

/**
 * M08-05 / M08-09: Settings › Lead pipeline. Who gets new leads (rules by brand, country, city and
 * source, one person or round robin, a fallback owner), the SLA hours per stage and source, the
 * automatic hand-off to sales at the MQL threshold, the brands that take WhatsApp leads, the
 * automatic replies per brand, channel and consent basis, and the brands' webhook / Zapier / Make
 * sources. Everyone reads; Owners change.
 */
export function PipelineSettings(props: { settings: Settings; sources: LeadSource[]; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const sourceLabel = useSourceLabel();
  const s = props.settings;
  const edit = s.canEdit;
  const [rules, setRules] = useState<OwnerRule[]>(s.ownerRules);
  const [fallback, setFallback] = useState(s.fallbackOwnerId ?? '');
  const [slaDefault, setSlaDefault] = useState(String(s.sla.default));
  const [slaStage, setSlaStage] = useState<Record<string, string>>(Object.fromEntries(STAGES.map((stage) => [stage, s.sla.stage?.[stage] !== undefined ? String(s.sla.stage[stage]) : ''])));
  const [slaSource, setSlaSource] = useState<Record<string, string>>(Object.fromEntries(Object.entries(s.sla.source ?? {}).map(([key, value]) => [key, String(value)])));
  const [handoff, setHandoff] = useState<AutoHandoff>(s.autoHandoff);
  const [whatsapp, setWhatsapp] = useState<string[]>(s.whatsappLeadBrands);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);
  const people = s.members.map((member) => ({ value: member.id, label: member.name }));
  const rulesFull = rules.length >= 20;

  function changeRule(index: number, change: Partial<OwnerRule>) {
    setRules((current) => current.map((rule, at) => (at === index ? { ...rule, ...change } : rule)));
  }

  async function save() {
    setBusy(true);
    setProblem(null);
    const cleanMatch = (match: OwnerRule['match']) => Object.fromEntries(Object.entries(match).filter(([, list]) => Array.isArray(list) && list.length > 0));
    const body = {
      ownerRules: rules.map((rule) => ({ ...rule, match: cleanMatch(rule.match) })),
      fallbackOwnerId: fallback || null,
      sla: {
        default: Number(slaDefault),
        stage: Object.fromEntries(Object.entries(slaStage).filter(([, value]) => value.trim() !== '').map(([key, value]) => [key, hours(value)])),
        source: Object.fromEntries(Object.entries(slaSource).filter(([, value]) => value.trim() !== '').map(([key, value]) => [key, hours(value)])),
      },
      autoHandoff: { ...handoff, conditions: handoff.conditions.filter((condition) => condition.values.length > 0) },
      whatsappLeadBrands: whatsapp,
    };
    const result = await api<Settings>('/v1/leads/settings', { method: 'PUT', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message || t('leads.failed') });
      return;
    }
    setRules(result.data.ownerRules);
    toast.show({ tone: 'success', message: t('leads.settings.saved') });
  }

  function addRule() {
    setRules((current) => current.concat({ id: ruleIdFor(current.map((rule) => rule.id)), name: t('leads.settings.newRule'), match: {}, assign: { kind: 'round_robin', userIds: [] } }));
  }

  const ruleIdFor = (taken: string[]) => {
    let n = taken.length + 1;
    while (taken.includes(`rule-${n}`)) n += 1;
    return `rule-${n}`;
  };

  return (
    <div className="leads-settings">
      <header className="leads-settings-head">
        <h1>{t('leads.settings.title')}</h1>
        <p className="muted">{t('leads.settings.intro')}</p>
        {!edit && <p className="muted">{t('leads.settings.readOnly')}</p>}
        {s.updatedBy && s.updatedAt && <p className="muted">{t('leads.settings.updated', { name: s.updatedBy, at: formatDateTime(t, s.updatedAt, props.timeZone) })}</p>}
      </header>

      <Card title={t('leads.settings.ownersTitle')}>
        <p className="muted">{t('leads.settings.ownersHelp')}</p>
        <ol className="leads-rules">
          {rules.map((rule, index) => (
            <li key={rule.id} className="leads-rule">
              <TextField label={t('leads.settings.ruleName')} value={rule.name} disabled={!edit} maxLength={80} onChange={(event) => changeRule(index, { name: event.target.value })} />
              <Fieldset legend={t('leads.filter.brand')}>
                {s.brands.map((brand) => (
                  <CheckboxField
                    key={brand.id}
                    label={brand.name}
                    disabled={!edit}
                    checked={rule.match.brandIds?.includes(brand.id) ?? false}
                    onChange={(event) => changeRule(index, { match: { ...rule.match, brandIds: event.target.checked ? [...(rule.match.brandIds ?? []), brand.id] : (rule.match.brandIds ?? []).filter((id) => id !== brand.id) } })}
                  />
                ))}
              </Fieldset>
              <Fieldset legend={t('leads.filter.source')}>
                {WIRED_SOURCES.map((source) => (
                  <CheckboxField
                    key={source}
                    label={sourceLabel(source)}
                    disabled={!edit}
                    checked={rule.match.sources?.includes(source) ?? false}
                    onChange={(event) => changeRule(index, { match: { ...rule.match, sources: event.target.checked ? [...(rule.match.sources ?? []), source] : (rule.match.sources ?? []).filter((item) => item !== source) } })}
                  />
                ))}
              </Fieldset>
              <TextField label={t('leads.settings.countries')} help={t('leads.settings.countriesHelp')} disabled={!edit} value={(rule.match.countries ?? []).join(', ')} onChange={(event) => changeRule(index, { match: { ...rule.match, countries: listFrom(event.target.value.toUpperCase()) } })} />
              <TextField label={t('leads.settings.cities')} help={t('leads.settings.citiesHelp')} disabled={!edit} value={(rule.match.cities ?? []).join(', ')} onChange={(event) => changeRule(index, { match: { ...rule.match, cities: listFrom(event.target.value) } })} />
              <SelectField
                label={t('leads.settings.assignKind')}
                disabled={!edit}
                value={rule.assign.kind}
                options={[
                  { value: 'round_robin', label: t('leads.settings.roundRobin') },
                  { value: 'user', label: t('leads.settings.onePerson') },
                ]}
                onChange={(event) => changeRule(index, { assign: event.target.value === 'user' ? { kind: 'user', userId: s.members[0]?.id ?? '' } : { kind: 'round_robin', userIds: [] } })}
              />
              {rule.assign.kind === 'user' ? (
                <SelectField label={t('leads.col.owner')} disabled={!edit} error={errors[`ownerRules.${index}.assign`]} value={rule.assign.userId} options={people} onChange={(event) => changeRule(index, { assign: { kind: 'user', userId: event.target.value } })} />
              ) : (
                <Fieldset legend={t('leads.settings.people')}>
                  {errors[`ownerRules.${index}.assign`] && (
                    <p className="field-error" role="alert">
                      {errors[`ownerRules.${index}.assign`]}
                    </p>
                  )}
                  {s.members.map((member) => {
                    const ids = rule.assign.kind === 'round_robin' ? rule.assign.userIds : [];
                    return (
                      <CheckboxField
                        key={member.id}
                        label={member.name}
                        disabled={!edit}
                        checked={ids.includes(member.id)}
                        onChange={(event) => changeRule(index, { assign: { kind: 'round_robin', userIds: event.target.checked ? [...ids, member.id] : ids.filter((id) => id !== member.id) } })}
                      />
                    );
                  })}
                </Fieldset>
              )}
              {edit && (
                <Button icon="delete" onClick={() => setRules((current) => current.filter((_, at) => at !== index))}>
                  {t('leads.settings.removeRule')}
                </Button>
              )}
            </li>
          ))}
        </ol>
        {edit && (
          <Button icon="add" disabled={rulesFull} onClick={addRule}>
            {t('leads.settings.addRule')}
          </Button>
        )}
        <SelectField label={t('leads.settings.fallback')} help={t('leads.settings.fallbackHelp')} disabled={!edit} error={errors.fallbackOwnerId} value={fallback} options={[{ value: '', label: t('leads.settings.noFallback') }, ...people]} onChange={(event) => setFallback(event.target.value)} />
      </Card>

      <Card title={t('leads.settings.slaTitle')}>
        <p className="muted">{t('leads.settings.slaHelp')}</p>
        <div className="leads-grid">
          <TextField label={t('leads.settings.slaDefault')} inputMode="decimal" required disabled={!edit} error={errors['sla.default']} value={slaDefault} onChange={(event) => setSlaDefault(event.target.value)} />
          {STAGES.map((stage) => (
            <TextField key={stage} label={t('leads.settings.slaStage', { stage: t(`leads.column.${keyPart(stage)}` as MessageKey) })} inputMode="decimal" disabled={!edit} error={errors[`sla.stage.${stage}`]} value={slaStage[stage] ?? ''} onChange={(event) => setSlaStage({ ...slaStage, [stage]: event.target.value })} />
          ))}
          {WIRED_SOURCES.map((source) => (
            <TextField key={source} label={t('leads.settings.slaSource', { source: sourceLabel(source) })} inputMode="decimal" disabled={!edit} error={errors[`sla.source.${source}`]} value={slaSource[source] ?? ''} onChange={(event) => setSlaSource({ ...slaSource, [source]: event.target.value })} />
          ))}
        </div>
      </Card>

      <Card title={t('leads.settings.handoffTitle')}>
        <p className="muted">{t('leads.settings.handoffHelp')}</p>
        <CheckboxField label={t('leads.settings.handoffOn')} disabled={!edit} checked={handoff.enabled} onChange={(event) => setHandoff({ ...handoff, enabled: event.target.checked })} />
        {handoff.enabled && (
          <div className="leads-grid">
            {HANDOFF_FIELDS.map((field) => {
              const condition = handoff.conditions.find((item) => item.field === field);
              const setValues = (values: string[]) => setHandoff({ ...handoff, conditions: [...handoff.conditions.filter((item) => item.field !== field), ...(values.length ? [{ field, values }] : [])] });
              const values = condition?.values ?? [];
              if (field === 'country')
                return <TextField key={field} label={t('leads.settings.handoffCountry')} help={t('leads.settings.countriesHelp')} disabled={!edit} value={values.join(', ')} onChange={(event) => setValues(listFrom(event.target.value.toUpperCase()))} />;
              const options =
                field === 'source'
                  ? WIRED_SOURCES.map((source) => ({ value: source as string, label: sourceLabel(source) }))
                  : field === 'brand'
                    ? s.brands.map((brand) => ({ value: brand.id, label: brand.name }))
                    : BASES.map((basis) => ({ value: basis as string, label: t(`leads.basis.${keyPart(basis)}` as MessageKey) }));
              return (
                <Fieldset key={field} legend={t(`leads.settings.handoffField.${keyPart(field)}` as MessageKey)}>
                  {options.map((option) => (
                    <CheckboxField key={option.value} label={option.label} disabled={!edit} checked={values.includes(option.value)} onChange={(event) => setValues(event.target.checked ? [...values, option.value] : values.filter((value) => value !== option.value))} />
                  ))}
                </Fieldset>
              );
            })}
          </div>
        )}
      </Card>

      <Card title={t('leads.settings.whatsappTitle')}>
        <p className="muted">{t('leads.settings.whatsappHelp')}</p>
        {s.brands.map((brand) => (
          <CheckboxField key={brand.id} label={brand.name} disabled={!edit} checked={whatsapp.includes(brand.id)} onChange={(event) => setWhatsapp(event.target.checked ? [...whatsapp, brand.id] : whatsapp.filter((id) => id !== brand.id))} />
        ))}
      </Card>

      {edit && (
        <div className="leads-save">
          <Button variant="primary" loading={busy} onClick={() => void save()}>
            {t('leads.save')}
          </Button>
        </div>
      )}

      <AutoReplies brands={s.brands} />
      <Sources initial={props.sources} brands={s.brands} canEdit={edit} timeZone={props.timeZone} />
    </div>
  );
}

/** The automatic reply per brand, channel and consent basis (service templates only where needed). */
function AutoReplies(props: { brands: { id: string; name: string }[] }) {
  const { t } = useI18n();
  const toast = useToast();
  const [brandId, setBrandId] = useState(props.brands[0]?.id ?? '');
  const [data, setData] = useState<AutoReplyRules | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = fieldErrors(problem);

  useEffect(() => {
    if (!brandId) return;
    void api<AutoReplyRules>(`/v1/leads/auto-replies?brandId=${brandId}`).then((result) => {
      if (!result.ok) return;
      setData(result.data);
      setChoice(Object.fromEntries(result.data.rules.map((rule) => [`${rule.channel}:${rule.basis}`, rule.templateId ?? (rule.whatsappTemplate ? `${rule.whatsappTemplate}|${rule.whatsappLanguage}` : '')])));
    });
  }, [brandId]);

  const optionsFor = (channel: string, basis: string) => {
    if (!data) return [];
    if (channel === 'whatsapp') return data.options.whatsapp.filter((item) => item.allowed.includes(basis)).map((item) => ({ value: `${item.name}|${item.language}`, label: `${item.label} (${item.language})` }));
    return data.options[channel as 'email' | 'sms'].filter((item) => item.allowed.includes(basis)).map((item) => ({ value: item.id, label: item.name }));
  };

  async function save() {
    setBusy(true);
    setProblem(null);
    const rules = Object.entries(choice)
      .filter(([, value]) => value)
      .map(([key, value]) => {
        const [channel, basis] = key.split(':');
        if (channel === 'whatsapp') {
          const [name, language] = value.split('|');
          return { channel, basis, whatsappTemplate: name, whatsappLanguage: language };
        }
        return { channel, basis, templateId: value };
      });
    const result = await api<AutoReplyRules>('/v1/leads/auto-replies', { method: 'PUT', body: { brandId, rules } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message || t('leads.failed') });
      return;
    }
    toast.show({ tone: 'success', message: t('leads.settings.saved') });
  }

  return (
    <Card title={t('leads.settings.repliesTitle')}>
      <p className="muted">{t('leads.settings.repliesHelp')}</p>
      <SelectField label={t('leads.filter.brand')} value={brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setBrandId(event.target.value)} />
      {data && (
        <div className="leads-grid">
          {REPLY_CHANNELS.flatMap((channel) =>
            BASES.map((basis) => {
              const key = `${channel}:${basis}`;
              const at = Object.keys(choice).filter((item) => choice[item]).indexOf(key);
              return (
                <SelectField
                  key={key}
                  label={t('leads.settings.replyFor', { channel: t(`leads.channel.${keyPart(channel)}` as MessageKey), basis: t(`leads.basis.${keyPart(basis)}` as MessageKey) })}
                  disabled={!data.canEdit}
                  error={at >= 0 ? (errors[`rules.${at}`] ?? errors[`rules.${at}.templateId`] ?? errors[`rules.${at}.whatsappTemplate`]) : undefined}
                  value={choice[key] ?? ''}
                  options={[{ value: '', label: t('leads.settings.noReply') }, ...optionsFor(channel, basis)]}
                  onChange={(event) => setChoice({ ...choice, [key]: event.target.value })}
                />
              );
            }),
          )}
        </div>
      )}
      {data && BASES.some((basis) => data.options.email.some((item) => item.id === choice[`email:${basis}`] && item.personal)) && <SupportBanner tone="warning" title={t('leads.settings.personalFallbacksTitle')} text={t('leads.settings.personalFallbacks')} />}
      {data?.canEdit && (
        <Button variant="primary" loading={busy} onClick={() => void save()}>
          {t('leads.settings.saveReplies')}
        </Button>
      )}
    </Card>
  );
}

/** The brands' signed webhook / Zapier / Make sources: the secret and key are shown once. */
function Sources(props: { initial: LeadSource[]; brands: { id: string; name: string }[]; canEdit: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [items, setItems] = useState(props.initial);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState({ brandId: props.brands[0]?.id ?? '', kind: 'webhook', name: '' });
  const [shown, setShown] = useState<{ name: string; secret: string; apiKey: string | null } | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const errors = fieldErrors(problem);

  async function reload() {
    const result = await api<{ items: LeadSource[] }>('/v1/lead-sources');
    if (result.ok) setItems(result.data.items);
  }

  async function create() {
    setBusy('create');
    setProblem(null);
    const result = await api<LeadSource & { secret: string; apiKey: string | null }>('/v1/lead-sources', { method: 'POST', body: draft });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setOpen(false);
    setShown({ name: result.data.name, secret: result.data.secret, apiKey: result.data.apiKey });
    await reload();
  }

  async function act(source: LeadSource, what: 'pause' | 'resume' | 'roll' | 'test') {
    setBusy(`${what}-${source.id}`);
    const result =
      what === 'roll'
        ? await api<{ secret: string; apiKey: string | null }>(`/v1/lead-sources/${source.id}/roll`, { method: 'POST' })
        : what === 'test'
          ? await api<{ status: string }>(`/v1/lead-sources/${source.id}/test`, { method: 'POST' })
          : await api(`/v1/lead-sources/${source.id}`, { method: 'PUT', body: { status: what === 'pause' ? 'paused' : 'active' } });
    setBusy(null);
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message || t('leads.failed') });
      return;
    }
    if (what === 'roll') {
      const data = result.data as { secret: string; apiKey: string | null };
      setShown({ name: source.name, secret: data.secret, apiKey: data.apiKey });
    } else if (what === 'test') toast.show({ tone: 'success', message: t('leads.sources.tested') });
    await reload();
  }

  return (
    <Card title={t('leads.sources.title')}>
      <p className="muted">{t('leads.sources.help')}</p>
      {items.length === 0 ? (
        <p className="muted">{t('leads.sources.none')}</p>
      ) : (
        <ul className="leads-sources">
          {items.map((source) => (
            <li key={source.id} className="leads-source">
              <div className="leads-source-head">
                <strong>{source.name}</strong>
                <StatusChip tone={source.status === 'active' ? 'success' : 'neutral'}>{t(`leads.sources.status.${keyPart(source.status)}` as MessageKey)}</StatusChip>
              </div>
              <div className="muted">
                {source.brand.name} · {t(`leads.source.${keyPart(source.kind)}` as MessageKey)} · {t('leads.sources.received', { count: source.received })}
                {source.lastReceivedAt && ` · ${t('leads.sources.last', { at: formatDateTime(t, source.lastReceivedAt, props.timeZone) })}`}
              </div>
              <code className="leads-source-url" dir="ltr">
                {source.url}
              </code>
              <div className="muted">
                {t('leads.sources.secretEnds', { last4: source.secretLast4 })}
                {source.apiKeyLast4 && ` · ${t('leads.sources.keyEnds', { last4: source.apiKeyLast4 })}`}
              </div>
              {props.canEdit && (
                <div className="leads-source-actions">
                  <Button size="sm" loading={busy === `test-${source.id}`} disabled={source.status !== 'active'} onClick={() => void act(source, 'test')}>
                    {t('leads.sources.test')}
                  </Button>
                  <Button size="sm" loading={busy === `roll-${source.id}`} onClick={() => void act(source, 'roll')}>
                    {t('leads.sources.roll')}
                  </Button>
                  <Button size="sm" loading={busy === `pause-${source.id}` || busy === `resume-${source.id}`} onClick={() => void act(source, source.status === 'active' ? 'pause' : 'resume')}>
                    {source.status === 'active' ? t('leads.sources.pause') : t('leads.sources.resume')}
                  </Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="muted">{t('leads.sources.seams')}</p>
      {props.canEdit && (
        <Button icon="add" onClick={() => setOpen(true)}>
          {t('leads.sources.add')}
        </Button>
      )}
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={t('leads.sources.add')}
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('leads.cancel')}</Button>
            <Button variant="primary" loading={busy === 'create'} onClick={() => void create()}>
              {t('leads.sources.create')}
            </Button>
          </>
        }
      >
        <div className="leads-stack">
          <SelectField label={t('leads.filter.brand')} required error={errors.brandId} value={draft.brandId} options={props.brands.map((brand) => ({ value: brand.id, label: brand.name }))} onChange={(event) => setDraft({ ...draft, brandId: event.target.value })} />
          <SelectField label={t('leads.sources.kind')} required value={draft.kind} options={KINDS.map((kind) => ({ value: kind, label: t(`leads.source.${keyPart(kind)}` as MessageKey) }))} onChange={(event) => setDraft({ ...draft, kind: event.target.value })} />
          <TextField label={t('leads.sources.name')} required error={errors.name} maxLength={120} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          <p className="muted">{t('leads.sources.createHelp')}</p>
        </div>
      </Modal>
      <Modal
        open={shown !== null}
        onClose={() => setShown(null)}
        title={t('leads.sources.secretTitle', { name: shown?.name ?? '' })}
        footer={
          <Button variant="primary" onClick={() => setShown(null)}>
            {t('leads.sources.copied')}
          </Button>
        }
      >
        <div className="leads-stack">
          <p>{t('leads.sources.secretOnce')}</p>
          <TextField label={t('leads.sources.secret')} readOnly value={shown?.secret ?? ''} dir="ltr" />
          {shown?.apiKey && <TextField label={t('leads.sources.apiKey')} readOnly value={shown.apiKey} dir="ltr" />}
        </div>
      </Modal>
    </Card>
  );
}
