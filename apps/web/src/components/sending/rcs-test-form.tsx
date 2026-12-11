'use client';

import { Button, SelectField, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { ContactPicker } from '@/components/journeys/contact-picker';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { Contact } from '@/lib/contacts';
import { type ChannelMessage, type ChannelSetupList, ChannelSetupPanel, codeWords } from './channel-setup';

const URL_HINT = 'https://';

type Chip = { type: 'reply' | 'url'; text: string; url: string };

/** M20-05: "Send a test RCS message" — text or a rich card with up to 4 buttons or suggested replies. */
export function RcsTestForm(props: { brandId: string; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [contact, setContact] = useState<Contact | null>(null);
  const [kind, setKind] = useState<'text' | 'card'>('card');
  const [category, setCategory] = useState('promotional');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [chips, setChips] = useState<Chip[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  const addChip = () => setChips((list) => list.concat([{ type: 'reply', text: '', url: '' }]));

  async function send() {
    if (!contact) return;
    setBusy(true);
    setProblem(null);
    const content = { kind, text, ...(kind === 'card' ? { title: title || null, imageUrl: imageUrl || null } : {}), buttons: chips.map((chip) => ({ type: chip.type, text: chip.text, ...(chip.type === 'url' ? { url: chip.url } : {}) })) };
    const result = await api<ChannelMessage>('/v1/channels/rcs/send-test', { method: 'POST', body: { brandId: props.brandId, contactId: contact.id, category, content } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const status = codeWords(t, 'sending.channel.msg', result.data.status);
    toast.show({ tone: result.data.status === 'sent' ? 'success' : 'error', message: result.data.failure ? `${status}: ${codeWords(t, 'sending.channel.failure', result.data.failure.split(',')[0]!.trim())}` : status });
    props.onSent();
  }

  return (
    <div className="send-form">
      <ContactPicker value={contact} onChange={setContact} />
      {contact && <p className="push-muted">{t('sending.rcs.to', { name: contact.displayName })}</p>}
      <div className="send-row">
        <SelectField
          label={t('sending.rcs.kind')}
          value={kind}
          onChange={(event) => setKind(event.target.value as 'text' | 'card')}
          options={[
            { value: 'card', label: t('sending.rcs.card') },
            { value: 'text', label: t('sending.rcs.text') },
          ]}
        />
        <SelectField
          label={t('sending.rcs.category')}
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          options={['promotional', 'transactional', 'service'].map((value) => ({ value, label: t(`push.category.${value}` as MessageKey) }))}
        />
      </div>
      {kind === 'card' && (
        <div className="send-row">
          <TextField label={t('sending.rcs.title')} value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} error={errors['content.title']} />
          <TextField label={t('sending.rcs.image')} value={imageUrl} placeholder={URL_HINT} onChange={(event) => setImageUrl(event.target.value)} error={errors['content.imageUrl']} />
        </div>
      )}
      <TextAreaField wide rows={3} label={t('sending.rcs.message')} value={text} maxLength={kind === 'card' ? 2000 : 3072} onChange={(event) => setText(event.target.value)} error={errors['content.text']} />
      {chips.map((chip, index) => (
        <div className="send-row" key={index}>
          <SelectField
            label={t('sending.rcs.buttonType')}
            value={chip.type}
            onChange={(event) => setChips((list) => list.map((item, at) => (at === index ? { ...item, type: event.target.value as Chip['type'] } : item)))}
            options={[
              { value: 'reply', label: t('sending.rcs.reply') },
              { value: 'url', label: t('sending.rcs.link') },
            ]}
          />
          <TextField label={t('sending.rcs.buttonText')} value={chip.text} maxLength={25} onChange={(event) => setChips((list) => list.map((item, at) => (at === index ? { ...item, text: event.target.value } : item)))} error={errors[`content.buttons.${index}.text`]} />
          {chip.type === 'url' && <TextField label={t('sending.rcs.buttonUrl')} value={chip.url} placeholder={URL_HINT} onChange={(event) => setChips((list) => list.map((item, at) => (at === index ? { ...item, url: event.target.value } : item)))} error={errors[`content.buttons.${index}.url`]} />}
          <Button variant="tertiary" onClick={() => setChips((list) => list.filter((_, at) => at !== index))}>
            {t('sending.rcs.removeButton')}
          </Button>
        </div>
      ))}
      <div className="send-actions">
        <Button variant="outline" disabled={chips.length >= 4} onClick={addChip}>
          {t('sending.rcs.addButton')}
        </Button>
        <Button variant="primary" loading={busy} disabled={!contact || !text.trim()} onClick={() => void send()}>
          {t('sending.rcs.send')}
        </Button>
      </div>
    </div>
  );
}

/** Settings › Channels › RCS (a client wrapper: the test form and simulate buttons are client code). */
export function RcsPanel(props: { data: ChannelSetupList; canSend: boolean; devTools: boolean; timeZone: string }) {
  const { t } = useI18n();
  return (
    <ChannelSetupPanel
      channel="rcs"
      data={props.data}
      canSend={props.canSend}
      devTools={props.devTools}
      timeZone={props.timeZone}
      intro={t('sending.rcs.intro')}
      testForm={(brandId, onSent) => <RcsTestForm brandId={brandId} onSent={onSent} />}
      simulate={[
        { event: 'delivered', label: t('sending.channel.sim.delivered') },
        { event: 'read', label: t('sending.channel.sim.read') },
        { event: 'reply', label: t('sending.channel.sim.reply'), body: { text: 'Yes please' } },
        { event: 'reply', label: t('sending.channel.sim.stop'), body: { text: 'STOP' } },
      ]}
      describe={(message) => `${message.content.kind === 'card' ? `${String(message.content.title ?? '')} · ` : ''}${String(message.content.text ?? '')}`.slice(0, 120)}
    />
  );
}
