'use client';

import { Button, Card, CheckboxField, DataGrid, EmptyState, Fieldset, SelectField, SideSheet, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import Link from 'next/link';
import { useState } from 'react';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api, fieldErrors, type ApiProblem } from '@/lib/api-client';
import { LANGUAGE_NATIVE, type Piece, type StudioOverview, type VariantSet, type VariantSetSummary } from '@/lib/studio';
import { CHANNELS, channelKey, STATUS_TONES, statusKey } from '@/lib/templates';

const MAX_MASTER = 600;

/**
 * M23-06: channel variants from one master message (typed, or a studio piece). The Content agent
 * writes one Draft template per channel; each is checked against the master's facts and goes
 * through approval like any template. Nothing is approved or sent here.
 */
export function VariantsTab(props: { overview: StudioOverview; items: VariantSetSummary[]; pieces: Piece[]; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const { overview } = props;
  const canMake = overview.can.write;
  const [items, setItems] = useState(props.items);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState<'text' | 'piece'>('text');
  const [brandId, setBrandId] = useState(overview.brands[0]?.id ?? '');
  const [pieceId, setPieceId] = useState(props.pieces[0]?.id ?? '');
  const [master, setMaster] = useState('');
  const [language, setLanguage] = useState(overview.brands[0]?.defaultLanguage ?? 'en');
  const [channels, setChannels] = useState<string[]>(['email', 'whatsapp', 'sms']);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [shown, setShown] = useState<VariantSet | null>(null);
  const errors = fieldErrors(problem);

  const toggle = (channel: string, on: boolean) => setChannels((current) => (on ? [...current, channel] : current.filter((item) => item !== channel)));

  async function make() {
    setBusy(true);
    setProblem(null);
    const body = { language, channels, ...(name.trim() ? { name: name.trim() } : {}), ...(source === 'piece' ? { pieceId } : { brandId, master }) };
    const result = await api<VariantSet>('/v1/studio/variants', { method: 'POST', body });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      if (!result.problem.fields.length) toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const made = result.data;
    const created = made.items.filter((item) => item.status === 'created').length;
    toast.show({ tone: created === made.items.length ? 'success' : 'warning', message: t('studio.variants.done', { created, total: made.items.length }) });
    setItems((current) => [made, ...current.filter((item) => item.id !== made.id)]);
    setOpen(false);
    setShown(made);
  }

  async function show(id: string) {
    const result = await api<VariantSet>(`/v1/studio/variants/${id}`);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    setShown(result.data);
  }

  return (
    <div className="studio-stack">
      <Card
        title={t('studio.variants.title')}
        titleAs="h2"
        actions={
          canMake && (
            <Button variant="primary" icon="ai" onClick={() => setOpen(true)}>
              {t('studio.variants.make')}
            </Button>
          )
        }
      >
        <p className="studio-muted">{t('studio.variants.intro')}</p>
        {items.length === 0 ? (
          <EmptyState title={t('studio.variants.empty')} text={t('studio.variants.emptyText')} />
        ) : (
          <DataGrid
            label={t('studio.variants.title')}
            rows={items}
            rowKey={(row) => row.id}
            columns={[
              { id: 'name', header: t('studio.col.name'), value: (row) => row.name, render: (row) => <Button variant="link" onClick={() => void show(row.id)}><bdi>{row.name}</bdi></Button>, mobile: 'title' },
              { id: 'brand', header: t('studio.col.brand'), value: (row) => row.brandName, render: (row) => <bdi>{row.brandName}</bdi>, desktopOnly: true },
              { id: 'language', header: t('studio.voices.language'), value: (row) => row.language, render: (row) => <bdi lang={row.language}>{LANGUAGE_NATIVE[row.language] ?? row.language}</bdi>, desktopOnly: true },
              {
                id: 'channels',
                header: t('studio.variants.channels'),
                value: (row) => row.channels.length,
                render: (row) => (
                  <span className="studio-chips">
                    {row.channels.map((item) => (
                      <StatusChip key={item.channel} tone={item.status === 'failed' ? 'error' : item.warnings ? 'warning' : 'success'}>
                        {t(channelKey(item.channel as never))}
                      </StatusChip>
                    ))}
                  </span>
                ),
                mobile: 'subtitle',
              },
              { id: 'made', header: t('studio.col.made'), value: (row) => row.createdAt, render: (row) => formatDateTime(t, row.createdAt, props.timeZone), desktopOnly: true },
            ]}
          />
        )}
      </Card>

      <SideSheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('studio.variants.makeTitle')}
        description={t('studio.variants.makeText')}
        icon="ai"
        size="lg"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>{t('studio.cancel')}</Button>
            <Button variant="primary" icon="ai" loading={busy} disabled={!channels.length} onClick={() => void make()}>
              {t('studio.variants.make')}
            </Button>
          </>
        }
      >
        <div className="studio-form">
          <SelectField label={t('studio.videos.source')} value={source} onChange={(event) => setSource(event.target.value as 'text' | 'piece')} options={[{ value: 'text', label: t('studio.variants.fromText') }, { value: 'piece', label: t('studio.variants.fromPiece') }]} />
          {source === 'piece' ? (
            <SelectField label={t('studio.variants.piece')} value={pieceId} error={errors.pieceId} onChange={(event) => setPieceId(event.target.value)} options={props.pieces.map((piece) => ({ value: piece.id, label: piece.name }))} help={props.pieces.length ? t('studio.variants.pieceHelp') : t('studio.variants.noPieces')} />
          ) : (
            <>
              <SelectField label={t('studio.col.brand')} value={brandId} error={errors.brandId} onChange={(event) => setBrandId(event.target.value)} options={overview.brands.map((brand) => ({ value: brand.id, label: brand.name }))} />
              <TextAreaField label={t('studio.variants.master')} rows={5} value={master} error={errors.master} dir="auto" lang={language} help={t('studio.voices.textHelp', { n: master.length, max: MAX_MASTER })} onChange={(event) => setMaster(event.target.value)} />
            </>
          )}
          <SelectField label={t('studio.voices.language')} value={language} error={errors.language} onChange={(event) => setLanguage(event.target.value)} options={['en', 'ar', 'hi'].map((code) => ({ value: code, label: LANGUAGE_NATIVE[code] ?? code }))} />
          <Fieldset legend={t('studio.variants.channels')}>
            {CHANNELS.map((channel) => (
              <CheckboxField key={channel} label={t(channelKey(channel))} checked={channels.includes(channel)} onChange={(event) => toggle(channel, event.target.checked)} />
            ))}
          </Fieldset>
          {errors.channels && <p className="studio-error" role="alert">{t('studio.variants.channelsRequired')}</p>}
          <TextField label={t('studio.voices.name')} value={name} onChange={(event) => setName(event.target.value)} />
        </div>
      </SideSheet>

      <SideSheet open={shown !== null} onClose={() => setShown(null)} title={shown?.name ?? ''} description={t('studio.variants.setText')} size="lg">
        {shown && (
          <div className="studio-stack">
            <div className="studio-note" role="note">
              <strong>{t('studio.variants.masterLabel')}</strong>
              <p dir="auto" lang={shown.language}>{shown.master}</p>
              {shown.truncated && <p className="studio-muted">{t('studio.variants.truncated')}</p>}
              {shown.facts.length > 0 && <p className="studio-muted">{t('studio.variants.facts', { facts: shown.facts.join(', ') })}</p>}
            </div>
            <ul className="studio-list">
              {shown.items.map((item) => (
                <li key={item.channel} className="studio-variant">
                  <strong>{t(channelKey(item.channel as never))}</strong>{' '}
                  {item.status === 'created' ? (
                    <>
                      {item.template && <StatusChip tone={STATUS_TONES[item.template.status as keyof typeof STATUS_TONES] ?? 'neutral'}>{t(statusKey(item.template.status as never))}</StatusChip>}{' '}
                      <Link href={`/content/templates/${item.templateId}`}>{t('studio.variants.openTemplate')}</Link>
                      {item.warnings.map((warning) => (
                        <p key={warning.fact} className="studio-error" role="note">
                          {t('studio.variants.factDropped', { fact: warning.fact })}
                        </p>
                      ))}
                    </>
                  ) : (
                    <>
                      <StatusChip tone="error">{t('studio.variants.notDrafted')}</StatusChip>
                      {item.reasons.map((reason) => (
                        <p key={reason.code} className="studio-error" role="note">
                          {reason.message ?? t('studio.variants.reasonCode', { code: reason.code })}
                        </p>
                      ))}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </SideSheet>
    </div>
  );
}
