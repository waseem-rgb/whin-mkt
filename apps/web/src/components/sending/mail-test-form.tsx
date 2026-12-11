'use client';

import { Button, Card, SelectField, TextAreaField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import { ContactPicker } from '@/components/journeys/contact-picker';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { Contact } from '@/lib/contacts';
import { type ChannelMessage, type ChannelSetupList, ChannelSetupPanel, codeWords } from './channel-setup';

type Preview = { format: 'postcard' | 'letter'; front: string; back: string; rtl: boolean };

/** M20-10: a postcard or letter from a front and back text with merge fields; preview, then send a test piece. */
export function MailTestForm(props: { brandId: string; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [contact, setContact] = useState<Contact | null>(null);
  const [category, setCategory] = useState('promotional');
  const [format, setFormat] = useState<'postcard' | 'letter'>('postcard');
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<'preview' | 'send' | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);
  const body = () => ({ brandId: props.brandId, contactId: contact?.id, category, format, front, back });

  async function show() {
    setBusy('preview');
    setProblem(null);
    const result = await api<Preview>('/v1/channels/mail/preview', { method: 'POST', body: body() });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      return;
    }
    setPreview(result.data);
  }

  async function send() {
    setBusy('send');
    setProblem(null);
    const result = await api<ChannelMessage>('/v1/channels/mail/send-test', { method: 'POST', body: body() });
    setBusy(null);
    if (!result.ok) {
      setProblem(result.problem);
      const missing = result.problem.fields.some((field) => field.field.startsWith('address.'));
      toast.show({ tone: 'error', message: missing ? t('sending.mail.addressMissing') : result.problem.message });
      return;
    }
    const status = codeWords(t, 'sending.channel.msg', result.data.status);
    toast.show({ tone: result.data.status === 'sent' ? 'success' : 'error', message: result.data.failure ? `${status}: ${codeWords(t, 'sending.channel.failure', result.data.failure.split(',')[0]!.trim())}` : status });
    props.onSent();
  }

  const max = format === 'postcard' ? 600 : 3000;
  return (
    <div className="send-form">
      <ContactPicker value={contact} onChange={setContact} />
      <div className="send-row">
        <SelectField
          label={t('sending.mail.format')}
          value={format}
          onChange={(event) => setFormat(event.target.value as 'postcard' | 'letter')}
          options={[
            { value: 'postcard', label: t('sending.mail.postcard') },
            { value: 'letter', label: t('sending.mail.letter') },
          ]}
        />
        <SelectField label={t('sending.rcs.category')} value={category} onChange={(event) => setCategory(event.target.value)} options={['promotional', 'transactional', 'service'].map((value) => ({ value, label: t(`push.category.${value}` as MessageKey) }))} />
      </div>
      <TextAreaField wide rows={4} label={format === 'postcard' ? t('sending.mail.front') : t('sending.mail.letterText')} value={front} maxLength={max} help={t('sending.mail.mergeHelp')} onChange={(event) => setFront(event.target.value)} error={errors.front} />
      <TextAreaField wide rows={3} label={format === 'postcard' ? t('sending.mail.back') : t('sending.mail.closing')} value={back} maxLength={max} onChange={(event) => setBack(event.target.value)} error={errors.back} />
      {preview && (
        <Card title={t('sending.mail.preview')} titleAs="h3">
          <div dir={preview.rtl ? 'rtl' : 'ltr'} className="mail-preview">
            <p className="push-muted">{preview.format === 'postcard' ? t('sending.mail.front') : t('sending.mail.letterText')}</p>
            <p>{preview.front}</p>
            <p className="push-muted">{preview.format === 'postcard' ? t('sending.mail.back') : t('sending.mail.closing')}</p>
            <p>{preview.back}</p>
          </div>
        </Card>
      )}
      <div className="send-actions">
        <Button variant="outline" loading={busy === 'preview'} disabled={!contact || !front.trim()} onClick={() => void show()}>
          {t('sending.mail.showPreview')}
        </Button>
        <Button variant="primary" loading={busy === 'send'} disabled={!contact || !front.trim()} onClick={() => void send()}>
          {t('sending.mail.send')}
        </Button>
      </div>
    </div>
  );
}

/** Settings › Channels › Direct mail. */
export function MailPanel(props: { data: ChannelSetupList; canSend: boolean; devTools: boolean; timeZone: string }) {
  const { t } = useI18n();
  return (
    <ChannelSetupPanel
      channel="mail"
      data={props.data}
      canSend={props.canSend}
      devTools={props.devTools}
      timeZone={props.timeZone}
      intro={t('sending.mail.intro')}
      testForm={(brandId, onSent) => <MailTestForm brandId={brandId} onSent={onSent} />}
      simulate={[
        { event: 'rendered', label: t('sending.mail.sim.rendered') },
        { event: 'mailed', label: t('sending.mail.sim.mailed') },
        { event: 'in_transit', label: t('sending.mail.sim.inTransit') },
        { event: 'delivered', label: t('sending.mail.sim.delivered') },
        { event: 'returned', label: t('sending.mail.sim.returned') },
      ]}
      describe={(message) => `${String(message.content.format ?? '')} · ${String(message.content.front ?? '')}`.slice(0, 120)}
    />
  );
}
