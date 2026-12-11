'use client';

import { StatusChip } from '@whinora/whin-ui';
import { useI18n } from '@/i18n/i18n-provider';
import { type MediaChecks, mediaCheckKey, mediaReasonKey } from '@/lib/studio';

/** M23-03: the AI label every AI-made media shows in the app (the file carries the burned-in mark). */
export function AiMediaLabel(props: { ai: boolean; withText?: boolean }) {
  const { t } = useI18n();
  if (!props.ai) return null;
  return (
    <span className="studio-ai-label">
      <StatusChip tone="info">{t('studio.media.aiLabel')}</StatusChip>
      {props.withText && <span className="studio-muted"> {t('studio.media.aiLabelText')}</span>}
    </span>
  );
}

const TONE = { pass: 'success', warn: 'warning', block: 'error' } as const;

/** The brand checker's result: Pass, Warn or Blocked, with the reasons. */
export function MediaCheckChip(props: { checks: MediaChecks | Record<string, never> }) {
  const { t } = useI18n();
  const status = (props.checks as MediaChecks).status;
  if (!status) return null;
  return <StatusChip tone={TONE[status]}>{t(mediaCheckKey(status))}</StatusChip>;
}

export function MediaCheckList(props: { checks: MediaChecks | Record<string, never> }) {
  const { t } = useI18n();
  const checks = props.checks as MediaChecks;
  if (!checks.status) return null;
  if (!checks.reasons.length) return <p className="studio-muted">{t('studio.media.passText')}</p>;
  return (
    <ul className="studio-list">
      {checks.reasons.map((reason, index) => (
        <li key={index} className={reason.severity === 'block' ? 'studio-error' : undefined}>
          <bdi>{t(mediaReasonKey(reason.code), { term: reason.term ?? '', share: String(reason.params?.share ?? ''), ratio: String(reason.params?.ratio ?? ''), needed: String(reason.params?.needed ?? '') })}</bdi>
        </li>
      ))}
    </ul>
  );
}
