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
const LANGUAGES = ['en', 'ar', 'hi'] as const;

/** M20-09: "Make a test call" — a spoken text (EN/AR/HI) or a recording link, then the key menu. */
export function VoiceTestForm(props: { brandId: string; onSent: () => void }) {
  const { t } = useI18n();
  const toast = useToast();
  const [contact, setContact] = useState<Contact | null>(null);
  const [category, setCategory] = useState('promotional');
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]>('en');
  const [text, setText] = useState('');
  const [recordingUrl, setRecordingUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  async function call() {
    if (!contact) return;
    setBusy(true);
    setProblem(null);
    const script = { language, text: text.trim() || null, recordingUrl: recordingUrl.trim() || null };
    const result = await api<ChannelMessage>('/v1/channels/voice/test-call', { method: 'POST', body: { brandId: props.brandId, contactId: contact.id, category, script } });
    setBusy(false);
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    const status = codeWords(t, 'sending.channel.msg', result.data.status);
    toast.show({ tone: result.data.status === 'blocked' || result.data.status === 'failed' ? 'error' : 'success', message: result.data.failure ? `${status}: ${codeWords(t, 'sending.channel.failure', result.data.failure.split(',')[0]!.trim())}` : status });
    props.onSent();
  }

  return (
    <div className="send-form">
      <ContactPicker value={contact} onChange={setContact} />
      {contact && <p className="push-muted">{t('sending.voice.to', { name: contact.displayName })}</p>}
      <div className="send-row">
        <SelectField
          label={t('sending.rcs.category')}
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          options={['promotional', 'transactional', 'service'].map((value) => ({ value, label: t(`push.category.${value}` as MessageKey) }))}
        />
        <SelectField label={t('sending.voice.language')} value={language} onChange={(event) => setLanguage(event.target.value as (typeof LANGUAGES)[number])} options={LANGUAGES.map((value) => ({ value, label: t(`sending.voice.lang.${value}` as MessageKey) }))} />
      </div>
      <TextAreaField wide rows={3} label={t('sending.voice.text')} value={text} maxLength={1000} help={t('sending.voice.textHelp')} onChange={(event) => setText(event.target.value)} error={errors['script.text']} />
      <TextField label={t('sending.voice.recording')} value={recordingUrl} placeholder={URL_HINT} help={t('sending.voice.recordingHelp')} onChange={(event) => setRecordingUrl(event.target.value)} error={errors['script.recordingUrl']} />
      <p className="push-muted">{t('sending.voice.menu')}</p>
      <div className="send-actions">
        <Button variant="primary" loading={busy} disabled={!contact || (!text.trim() && !recordingUrl.trim())} onClick={() => void call()}>
          {t('sending.voice.call')}
        </Button>
      </div>
    </div>
  );
}

/** Settings › Channels › Voice. */
export function VoicePanel(props: { data: ChannelSetupList; canSend: boolean; devTools: boolean; timeZone: string }) {
  const { t } = useI18n();
  return (
    <ChannelSetupPanel
      channel="voice"
      data={props.data}
      canSend={props.canSend}
      devTools={props.devTools}
      timeZone={props.timeZone}
      intro={t('sending.voice.intro')}
      testForm={(brandId, onSent) => <VoiceTestForm brandId={brandId} onSent={onSent} />}
      simulate={[
        { event: 'answered', label: t('sending.voice.sim.answered') },
        { event: 'key1', label: t('sending.voice.sim.key1') },
        { event: 'key2', label: t('sending.voice.sim.key2') },
        { event: 'completed', label: t('sending.voice.sim.completed') },
        { event: 'no_answer', label: t('sending.voice.sim.noAnswer') },
        { event: 'busy', label: t('sending.voice.sim.busy') },
      ]}
      describe={(message) => String(message.content.text ?? message.content.recordingUrl ?? '').slice(0, 120)}
    />
  );
}
