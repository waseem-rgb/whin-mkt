'use client';

import { Button, Card, ConfirmDialog, EmptyState, FactList, SelectField, StatusChip, SupportBanner, TextAreaField, TextField, useToast } from '@whinora/whin-ui';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { formatDateTime } from '@/i18n/dates';
import { useI18n } from '@/i18n/i18n-provider';
import { type ApiProblem, api, fieldErrors } from '@/lib/api-client';
import type { PushSettings } from '@/lib/push';

/**
 * Settings › Channels › Push (M07-07): per brand, the web push (VAPID) keys made here, the Android
 * (FCM) and iOS (APNs) keys (sealed; only the last 4 characters are shown), the words of the
 * subscribe prompt and its link. channels:view reads; integrations:manage changes.
 */
export function PushSettingsPanel(props: { items: PushSettings[]; canManage: boolean; timeZone: string }) {
  const { t } = useI18n();
  if (!props.items.length) return <EmptyState title={t('push.settings.noBrands')} text={t('push.settings.noBrandsText')} />;
  return (
    <div className="settings-stack">
      <p className="push-muted">{t('push.settings.intro')}</p>
      {props.items.map((item) => (
        <BrandPush key={item.brand.id} initial={item} canManage={props.canManage} timeZone={props.timeZone} />
      ))}
    </div>
  );
}

function BrandPush(props: { initial: PushSettings; canManage: boolean; timeZone: string }) {
  const { t } = useI18n();
  const toast = useToast();
  const [item, setItem] = useState(props.initial);
  const [subject, setSubject] = useState(item.web.subject ?? '');
  const [rotate, setRotate] = useState(false);
  const [mode, setMode] = useState(item.mode);
  const [fcmProject, setFcmProject] = useState(item.fcm.projectId ?? '');
  const [fcmKey, setFcmKey] = useState('');
  const [apnsKeyId, setApnsKeyId] = useState(item.apns.keyId ?? '');
  const [apnsTeam, setApnsTeam] = useState(item.apns.teamId ?? '');
  const [apnsBundle, setApnsBundle] = useState(item.apns.bundleId ?? '');
  const [apnsKey, setApnsKey] = useState('');
  const [apnsEnvironment, setApnsEnvironment] = useState<'sandbox' | 'production'>(item.apns.environment ?? 'production');
  const [tested, setTested] = useState<Record<string, { ok: boolean; mode: string; code: string | null }>>({});
  const [promptTitle, setPromptTitle] = useState(item.prompt.en?.title ?? '');
  const [promptText, setPromptText] = useState(item.prompt.en?.text ?? '');
  const [busy, setBusy] = useState('');
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const errors = fieldErrors(problem);

  async function makeKeys() {
    setRotate(false);
    setBusy('vapid');
    setProblem(null);
    const result = await api<PushSettings>(`/v1/push/settings/${item.brand.id}/vapid`, { method: 'POST', body: { subject } });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setItem(result.data);
    toast.show({ tone: 'success', message: t('push.settings.keysMade') });
  }

  async function save() {
    setBusy('save');
    setProblem(null);
    const body = {
      mode,
      fcm: { projectId: fcmProject || null, ...(fcmKey ? { serviceAccount: fcmKey } : {}) },
      apns: { keyId: apnsKeyId || null, teamId: apnsTeam || null, bundleId: apnsBundle || null, environment: apnsEnvironment, ...(apnsKey ? { key: apnsKey } : {}) },
      prompt: { ...item.prompt, en: { title: promptTitle, text: promptText } },
    };
    const result = await api<PushSettings>(`/v1/push/settings/${item.brand.id}`, { method: 'PUT', body });
    setBusy('');
    if (!result.ok) {
      setProblem(result.problem);
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setItem(result.data);
    setFcmKey('');
    setApnsKey('');
    toast.show({ tone: 'success', message: t('push.settings.saved') });
  }

  /** M20-04: practice signs a token with the saved key on this computer; live asks Google / Apple. */
  async function testKeys(platform: 'android' | 'ios') {
    setBusy(`test-${platform}`);
    const result = await api<{ ok: boolean; mode: string; code: string | null }>(`/v1/push/settings/${item.brand.id}/test`, { method: 'POST', body: { platform } });
    setBusy('');
    if (!result.ok) {
      toast.show({ tone: 'error', message: result.problem.message });
      return;
    }
    setTested((current) => ({ ...current, [platform]: result.data }));
    toast.show({ tone: result.data.ok ? 'success' : 'error', message: result.data.ok ? t('sending.push.testOk') : t('sending.push.testFailed') });
  }

  function testLine(platform: 'android' | 'ios') {
    const result = tested[platform];
    if (!result) return null;
    const mode = result.mode === 'live' ? t('sending.push.modeLive') : t('sending.push.modePractice');
    return (
      <p className="push-muted" role="status">
        <StatusChip tone={result.ok ? 'success' : 'error'}>{result.ok ? t('sending.push.testPassed') : t('sending.push.testNotPassed')}</StatusChip> {mode}
        {result.code ? ` · ${t(`sending.push.code.${result.code.replaceAll('_', '-')}` as MessageKey)}` : ''}
      </p>
    );
  }

  return (
    <Card title={item.brand.name} titleAs="h2" actions={<StatusChip tone={item.configured ? 'success' : 'neutral'}>{item.configured ? t('push.settings.ready') : t('push.settings.notSet')}</StatusChip>}>
      <FactList
        facts={[
          { id: 'subscribers', label: t('push.settings.subscribers'), value: t('push.settings.subscribersValue', { active: item.subscribers.active, unsubscribed: item.subscribers.unsubscribed }) },
          { id: 'mode', label: t('push.settings.mode'), value: item.mode === 'live' ? t('push.settings.modeLive') : t('push.settings.modeMock') },
          ...(item.web.publicKey ? [{ id: 'public', label: t('push.settings.publicKey'), value: <code className="push-code">{item.web.publicKey}</code> }] : []),
          ...(item.web.createdAt ? [{ id: 'created', label: t('push.settings.keysCreated'), value: formatDateTime(t, item.web.createdAt, props.timeZone) }] : []),
          ...(item.subscribeUrl ? [{ id: 'link', label: t('push.settings.subscribeLink'), value: <a href={item.subscribeUrl} target="_blank" rel="noreferrer"><bdi dir="ltr">{item.subscribeUrl}</bdi></a> }] : []),
          { id: 'fcm', label: t('sending.push.serviceAccount'), value: item.fcm.keyEnding ? `${t('push.settings.endsWith', { last4: item.fcm.keyEnding })}${item.fcm.clientEmail ? ` · ${item.fcm.clientEmail}` : ''}` : t('push.settings.notSaved') },
          { id: 'apns', label: t('push.settings.apnsKey'), value: item.apns.keyEnding ? t('push.settings.endsWith', { last4: item.apns.keyEnding }) : t('push.settings.notSaved') },
        ]}
      />
      <p className="push-muted">{t('push.settings.privateNote')}</p>
      {props.canManage && (
        <div className="send-form push-form">
          <h3 className="push-h3">{t('push.settings.webTitle')}</h3>
          <TextField label={t('push.settings.subject')} help={t('push.settings.subjectHint')} value={subject} onChange={(e) => setSubject(e.target.value)} error={errors.subject} />
          <div className="send-actions">
            <Button variant={item.configured ? 'outline' : 'primary'} icon="lock" loading={busy === 'vapid'} disabled={!subject.trim()} onClick={() => (item.configured ? setRotate(true) : void makeKeys())}>
              {item.configured ? t('push.settings.rotate') : t('push.settings.makeKeys')}
            </Button>
          </div>
          <h3 className="push-h3">{t('push.settings.sendingTitle')}</h3>
          <SelectField
            label={t('push.settings.mode')}
            value={mode}
            onChange={(e) => setMode(e.target.value as 'mock' | 'live')}
            options={[
              { value: 'mock', label: t('push.settings.modeMock') },
              { value: 'live', label: t('push.settings.modeLive') },
            ]}
            help={item.liveAllowed ? t('push.settings.liveOn') : t('push.settings.liveOff')}
          />
          {mode === 'live' && !item.liveAllowed && <SupportBanner tone="warning" icon="warning" title={t('push.settings.liveOffTitle')} text={t('push.settings.liveOffText')} />}
          <h3 className="push-h3">{t('push.settings.androidTitle')}</h3>
          <div className="send-row">
            <TextField label={t('push.settings.fcmProject')} value={fcmProject} onChange={(e) => setFcmProject(e.target.value)} error={errors['fcm.projectId']} />
          </div>
          <TextAreaField wide label={t('sending.push.serviceAccount')} help={t('sending.push.serviceAccountHelp')} rows={3} autoComplete="off" value={fcmKey} placeholder={item.fcm.keyEnding ? t('push.settings.keepKey', { last4: item.fcm.keyEnding }) : ''} onChange={(e) => setFcmKey(e.target.value)} error={errors['fcm.serviceAccount']} />
          <div className="send-actions">
            <Button variant="outline" loading={busy === 'test-android'} disabled={!item.fcm.keyEnding} onClick={() => void testKeys('android')}>
              {t('sending.push.testAndroid')}
            </Button>
          </div>
          {testLine('android')}
          <h3 className="push-h3">{t('push.settings.iosTitle')}</h3>
          <div className="send-row">
            <TextField label={t('push.settings.apnsKeyId')} value={apnsKeyId} onChange={(e) => setApnsKeyId(e.target.value)} error={errors['apns.keyId']} />
            <TextField label={t('push.settings.apnsTeam')} value={apnsTeam} onChange={(e) => setApnsTeam(e.target.value)} error={errors['apns.teamId']} />
            <TextField label={t('push.settings.apnsBundle')} value={apnsBundle} onChange={(e) => setApnsBundle(e.target.value)} error={errors['apns.bundleId']} />
            <SelectField
              label={t('sending.push.environment')}
              value={apnsEnvironment}
              onChange={(e) => setApnsEnvironment(e.target.value as 'sandbox' | 'production')}
              options={[
                { value: 'production', label: t('sending.push.production') },
                { value: 'sandbox', label: t('sending.push.sandbox') },
              ]}
              error={errors['apns.environment']}
            />
          </div>
          <TextAreaField wide label={t('push.settings.apnsKey')} rows={3} autoComplete="off" value={apnsKey} placeholder={item.apns.keyEnding ? t('push.settings.keepKey', { last4: item.apns.keyEnding }) : ''} onChange={(e) => setApnsKey(e.target.value)} error={errors['apns.key']} />
          <div className="send-actions">
            <Button variant="outline" loading={busy === 'test-ios'} disabled={!item.apns.keyEnding} onClick={() => void testKeys('ios')}>
              {t('sending.push.testIos')}
            </Button>
          </div>
          {testLine('ios')}
          <p className="push-muted">{t('sending.push.platformNote')}</p>
          <h3 className="push-h3">{t('push.settings.promptTitle')}</h3>
          <TextField label={t('push.settings.promptHeading')} help={t('push.settings.promptHint')} value={promptTitle} maxLength={80} onChange={(e) => setPromptTitle(e.target.value)} />
          <TextAreaField wide label={t('push.settings.promptText')} rows={2} maxLength={300} value={promptText} onChange={(e) => setPromptText(e.target.value)} />
          <div className="send-actions send-actions-end">
            <Button variant="primary" loading={busy === 'save'} onClick={() => void save()}>
              {t('push.settings.save')}
            </Button>
          </div>
        </div>
      )}
      <ConfirmDialog open={rotate} onCancel={() => setRotate(false)} onConfirm={() => void makeKeys()} title={t('push.settings.rotateTitle')} description={t('push.settings.rotateText', { count: item.subscribers.active })} confirmLabel={t('push.settings.rotate')} />
    </Card>
  );
}
