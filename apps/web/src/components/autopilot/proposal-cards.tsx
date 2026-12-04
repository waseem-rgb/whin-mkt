'use client';

import { Button, CheckboxField, DateField, Modal, StatusChip, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import Link from 'next/link';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { PROPOSAL_TONE, type Proposal, type Reason } from '@/lib/autopilot';

const CHANNELS = ['email', 'whatsapp', 'sms', 'push', 'social', 'ads'] as const;

export function useReasonText() {
  const { t } = useI18n();
  return (reason: Reason) => t(`autopilot.reason.${reason.code.replaceAll('_', '-')}` as MessageKey, reason.params);
}

/**
 * M17-01: the agents' proposals as AI chips — one tap to approve, Change (edit before approving) or
 * Skip. Approving makes a segment or a draft campaign (never a send or a spend); for 24 hours Undo
 * archives it again. The decision is the Inbox request's: the same permissions and limits apply.
 */
export function ProposalCards(props: { proposals: Proposal[]; canDecide: boolean; timeZone: string; onChanged: (proposal: Proposal) => void; compact?: boolean }) {
  const { t } = useI18n();
  const toast = useToast();
  const reasonText = useReasonText();
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<Proposal | null>(null);

  async function act(proposal: Proposal, action: 'approve' | 'skip' | 'undo', message: MessageKey) {
    setBusy(`${action}:${proposal.id}`);
    const result = await api<Proposal>(`/v1/autopilot/proposals/${proposal.id}/${action}`, { method: 'POST', body: {} });
    setBusy(null);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onChanged(result.data);
    toast.show({ tone: 'success', message: t(message) });
  }

  const levels = { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') };
  return (
    <div className="autopilot-cards">
      {props.proposals.map((proposal) => {
        const open = proposal.status === 'proposed';
        const detail = proposal.detail;
        const why = typeof detail.why === 'string' && detail.why ? [detail.why] : [];
        return (
          <AiChip
            key={proposal.id}
            title={proposal.title}
            confidence={proposal.confidence}
            reasons={[...proposal.reasons.map(reasonText), ...why]}
            reasonsOpen={!props.compact}
            busy={busy?.endsWith(proposal.id)}
            labels={{ level: levels, why: t('copilot.chip.why'), accept: t('autopilot.approve'), change: t('autopilot.edit'), dismiss: t('autopilot.skip') }}
            {...(open && props.canDecide
              ? {
                  onAccept: () => void act(proposal, 'approve', 'autopilot.approved'),
                  onChange: proposal.kind === 'insight' && !props.compact ? undefined : () => setEditing(proposal),
                  onDismiss: () => void act(proposal, 'skip', 'autopilot.skipped'),
                }
              : {})}
          >
            <p className="autopilot-inline">
              <StatusChip tone={PROPOSAL_TONE[proposal.status]}>{t(`autopilot.status.${proposal.status}` as MessageKey)}</StatusChip>
              <span>{t(`autopilot.makes.${proposal.kind}` as MessageKey)}</span>
              {proposal.edited && <span className="muted">{t('autopilot.edited')}</span>}
              {proposal.sample && <StatusChip tone="neutral">{t('autopilot.sample')}</StatusChip>}
            </p>
            {proposal.kind !== 'insight' && typeof detail.name === 'string' && (
              <p>
                <strong>{t('autopilot.field.name')}</strong> <bdi>{detail.name}</bdi>
                {Array.isArray(detail.channels) && (detail.channels as string[]).length > 0 && <> · {(detail.channels as string[]).map((one) => t(`autopilot.channel.${one}` as MessageKey)).join(', ')}</>}
                {typeof detail.startsOn === 'string' && <> · <bdi>{detail.startsOn}</bdi> – <bdi>{String(detail.endsOn ?? '')}</bdi></>}
              </p>
            )}
            {proposal.kind === 'insight' && (
              <p>
                <Link href={detail.link === 'sendTimes' ? '/agents?tab=sendTimes' : '/surveys'}>{t(detail.link === 'sendTimes' ? 'autopilot.open.sendTimes' : 'autopilot.open.surveys')}</Link>
              </p>
            )}
            {proposal.status === 'approved' && (
              <p className="autopilot-inline">
                {proposal.result && (
                  <Link href={proposal.result.type === 'segment' ? `/audience/segments/${proposal.result.id}` : `/campaigns/${proposal.result.id}`}>
                    {t(proposal.result.type === 'segment' ? 'autopilot.open.segment' : 'autopilot.open.campaign')}
                  </Link>
                )}
                {proposal.decidedBy && proposal.decidedAt && <span className="muted">{t('autopilot.decidedBy', { name: proposal.decidedBy, at: formatDateTime(t, proposal.decidedAt, props.timeZone) })}</span>}
                {props.canDecide && proposal.result && proposal.undoUntil && new Date(proposal.undoUntil).getTime() > Date.now() && (
                  <Button size="sm" variant="outline" icon="undo" loading={busy === `undo:${proposal.id}`} onClick={() => void act(proposal, 'undo', 'autopilot.undone')}>
                    {t('autopilot.undo')}
                  </Button>
                )}
              </p>
            )}
          </AiChip>
        );
      })}
      {editing && (
        <EditProposal
          proposal={editing}
          onClose={() => setEditing(null)}
          onSaved={(proposal) => {
            setEditing(null);
            props.onChanged(proposal);
            toast.show({ tone: 'success', message: t('autopilot.editSaved') });
          }}
        />
      )}
    </div>
  );
}

/** Change a proposal before approving: its words, name, channels and dates (the agent's rules stay). */
function EditProposal(props: { proposal: Proposal; onClose: () => void; onSaved: (proposal: Proposal) => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const detail = props.proposal.detail;
  const [title, setTitle] = useState(props.proposal.title);
  const [name, setName] = useState(typeof detail.name === 'string' ? detail.name : '');
  const [message, setMessage] = useState(typeof detail.message === 'string' ? detail.message : '');
  const [channels, setChannels] = useState<string[]>(Array.isArray(detail.channels) ? (detail.channels as string[]) : []);
  const [startsOn, setStartsOn] = useState(typeof detail.startsOn === 'string' ? detail.startsOn : '');
  const [endsOn, setEndsOn] = useState(typeof detail.endsOn === 'string' ? detail.endsOn : '');
  const [saving, setSaving] = useState(false);
  const campaign = props.proposal.kind === 'campaign';

  async function save() {
    setSaving(true);
    const body: Record<string, unknown> = { title };
    if (props.proposal.kind !== 'insight') body.name = name;
    if (campaign) Object.assign(body, { message, channels, ...(startsOn ? { startsOn } : {}), ...(endsOn ? { endsOn } : {}) });
    const result = await api<Proposal>(`/v1/autopilot/proposals/${props.proposal.id}`, { method: 'PUT', body });
    setSaving(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onSaved(result.data);
  }

  return (
    <Modal
      open
      onClose={props.onClose}
      title={t('autopilot.editTitle')}
      description={t('autopilot.editHint')}
      footer={
        <>
          <Button variant="outline" onClick={props.onClose}>
            {t('autopilot.cancel')}
          </Button>
          <Button loading={saving} onClick={() => void save()}>
            {t('autopilot.saveEdit')}
          </Button>
        </>
      }
    >
      <div className="autopilot-form">
        <TextField label={t('autopilot.field.title')} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} />
        {props.proposal.kind !== 'insight' && <TextField label={t('autopilot.field.name')} value={name} maxLength={120} onChange={(event) => setName(event.target.value)} />}
        {campaign && (
          <>
            <TextAreaField label={t('autopilot.field.message')} value={message} maxLength={2000} onChange={(event) => setMessage(event.target.value)} />
            <fieldset className="autopilot-channels">
              <legend>{t('autopilot.field.channels')}</legend>
              {CHANNELS.map((channel) => (
                <CheckboxField
                  key={channel}
                  label={t(`autopilot.channel.${channel}` as MessageKey)}
                  checked={channels.includes(channel)}
                  onChange={(event) => setChannels(event.target.checked ? [...channels, channel] : channels.filter((one) => one !== channel))}
                />
              ))}
            </fieldset>
            <DateField label={t('autopilot.field.startsOn')} value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
            <DateField label={t('autopilot.field.endsOn')} value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
          </>
        )}
      </div>
    </Modal>
  );
}
