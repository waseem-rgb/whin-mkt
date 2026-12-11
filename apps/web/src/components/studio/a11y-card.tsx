'use client';

import { Button, Card, StatusChip, TextAreaField, useToast } from '@whinora/whin-ui';
import { AiChip } from '@whinora/whin-ui/mkt';
import { useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { A11Y_TONE, type A11yFix, type A11yReport, type A11yResult, LANGUAGE_NATIVE, type MediaDetail } from '@/lib/studio';

type FixResult = Promise<unknown>;
type FixHandler = (fix: A11yFix) => FixResult;

/** API codes are snake_case; translation keys are camelCase. */
const camel = (value: string) => value.replace(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());

/** One result in words: the check, Pass / Warn / Fail, and the reason with its figures. */
function ResultLine(props: { result: A11yResult; fixing: A11yFix | null; canFix: boolean; onFix?: (fix: A11yFix) => void }) {
  const { t } = useI18n();
  const { result } = props;
  return (
    <li className="studio-a11y-line">
      <div className="studio-inline">
        <StatusChip tone={A11Y_TONE[result.status]}>{t(`studio.a11y.status.${result.status}` as MessageKey)}</StatusChip>
        <strong>{t(`studio.a11y.check.${camel(result.check)}` as MessageKey)}</strong>
      </div>
      <p className="studio-muted">{t(`studio.a11y.code.${camel(result.code)}` as MessageKey, result.params ?? {})}</p>
      {result.fix && result.status !== 'pass' && props.canFix && props.onFix && (
        <Button variant="outline" loading={props.fixing === result.fix} onClick={() => props.onFix!(result.fix!)}>
          {t(`studio.a11y.fix.${result.fix}` as MessageKey)}
        </Button>
      )}
    </li>
  );
}

/**
 * M23-10: the accessibility report of a piece, image or video — every check with Pass, Warn or
 * Fail and why, and the one-click fix where one exists (people with content:edit).
 */
export function A11yCard(props: { report: A11yReport | null; canFix: boolean; onFix?: FixHandler }) {
  const { t } = useI18n();
  const [fixing, setFixing] = useState<A11yFix | null>(null);
  if (!props.report) return null;
  async function fix(which: A11yFix) {
    setFixing(which);
    await props.onFix?.(which);
    setFixing(null);
  }
  return (
    <Card title={t('studio.a11y.title')} titleAs="h2" icon="check" actions={<StatusChip tone={A11Y_TONE[props.report.status]}>{t(`studio.a11y.status.${props.report.status}` as MessageKey)}</StatusChip>}>
      <ul className="studio-list">
        {props.report.results.map((result) => (
          <ResultLine key={result.check} result={result} fixing={fixing} canFix={props.canFix} onFix={(which) => void fix(which)} />
        ))}
      </ul>
    </Card>
  );
}

/**
 * M23-10: the alt text of a generated image or video — an AI suggestion in EN/AR/HI and the
 * content's language to accept, change or dismiss, with Undo for 30 seconds.
 */
export function AltTextCard(props: { media: MediaDetail; onChange: (media: MediaDetail) => void }) {
  const { t, locale } = useI18n();
  const toast = useToast();
  const { media } = props;
  const [busy, setBusy] = useState(false);
  const [changing, setChanging] = useState(false);
  const [draft, setDraft] = useState<Record<string, string>>(media.alt ?? {});
  const canEdit = media.can.fix;
  const languages = Object.keys(media.alt ?? { en: '' });

  async function decide(body: { action: 'accept' | 'edit' | 'dismiss' | 'undo'; alt?: Record<string, string> }) {
    setBusy(true);
    const result = await api<MediaDetail>(`/v1/studio/media/${media.id}/alt`, { method: 'POST', body });
    setBusy(false);
    if (!result.ok) return toast.show({ tone: 'error', message: result.problem.message });
    props.onChange(result.data);
    setChanging(false);
    if (body.action !== 'undo') toast.show({ tone: 'success', message: t(`studio.alt.done.${body.action}` as MessageKey), action: { label: t('studio.alt.undo'), onClick: () => void decide({ action: 'undo' }) } });
  }

  const shown = media.alt?.[locale] ?? media.alt?.en ?? '';
  return (
    <Card title={t('studio.alt.title')} titleAs="h2">
      {!media.alt || media.altState === 'dismissed' ? (
        <p className="studio-muted">{t(media.altState === 'dismissed' ? 'studio.alt.dismissed' : 'studio.alt.none')}</p>
      ) : media.altState === 'suggested' && canEdit && !changing ? (
        <AiChip
          title={t('studio.alt.suggested')}
          reasons={[t('studio.alt.reason')]}
          labels={{ level: { high: t('copilot.chip.level.high'), medium: t('copilot.chip.level.medium'), low: t('copilot.chip.level.low') }, why: t('copilot.chip.why'), accept: t('studio.alt.accept'), change: t('studio.alt.change'), dismiss: t('copilot.chip.dismiss') }}
          busy={busy}
          onAccept={() => void decide({ action: 'accept' })}
          onChange={() => setChanging(true)}
          onDismiss={() => void decide({ action: 'dismiss' })}
        >
          <p dir="auto">{shown}</p>
        </AiChip>
      ) : (
        !changing && (
          <>
            <p dir="auto">{shown}</p>
            <p className="studio-muted">{t(`studio.alt.state.${media.altState ?? 'suggested'}` as MessageKey)}</p>
            {canEdit && (
              <Button variant="outline" onClick={() => setChanging(true)}>
                {t('studio.alt.change')}
              </Button>
            )}
          </>
        )
      )}
      {changing && (
        <div className="studio-form">
          {languages.map((code) => (
            <TextAreaField key={code} label={t('studio.alt.in', { language: LANGUAGE_NATIVE[code] ?? code })} rows={2} lang={code} dir="auto" value={draft[code] ?? ''} help={t('studio.alt.help')} onChange={(event) => setDraft({ ...draft, [code]: event.target.value })} />
          ))}
          <div className="studio-actions">
            <Button variant="primary" loading={busy} onClick={() => void decide({ action: 'edit', alt: draft })}>
              {t('studio.alt.save')}
            </Button>
            <Button variant="tertiary" onClick={() => setChanging(false)}>
              {t('studio.alt.cancel')}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
