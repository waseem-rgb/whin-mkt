'use client';

import { Button, Icon, StatusChip } from '@whinora/whin-ui';
import { formatDateTime } from '@/i18n/dates';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import type { LeadQuality } from '@/lib/leads';

const GRADE_TONE: Record<string, 'success' | 'info' | 'warning' | 'error'> = { A: 'success', B: 'info', C: 'warning', D: 'error' };
const GRADE_KEY: Record<string, MessageKey> = { A: 'quality.grade.a', B: 'quality.grade.b', C: 'quality.grade.c', D: 'quality.grade.d' };
const RESULT_ICON: Record<string, 'check' | 'warning' | 'close' | 'info'> = { pass: 'check', warn: 'warning', fail: 'close', info: 'info' };
const RESULT_KEY: Record<string, MessageKey> = { pass: 'quality.result.pass', warn: 'quality.result.warn', fail: 'quality.result.fail', info: 'quality.result.info' };
const REASON_KEY: Record<string, MessageKey> = {
  email_none: 'quality.reason.emailNone',
  email_disposable: 'quality.reason.emailDisposable',
  email_no_mail_server: 'quality.reason.emailNoMailServer',
  email_not_checked: 'quality.reason.emailNotChecked',
  email_ok: 'quality.reason.emailOk',
  phone_none: 'quality.reason.phoneNone',
  phone_invalid: 'quality.reason.phoneInvalid',
  phone_foreign: 'quality.reason.phoneForeign',
  phone_ok: 'quality.reason.phoneOk',
  unreachable: 'quality.reason.unreachable',
  name_missing: 'quality.reason.nameMissing',
  name_junk: 'quality.reason.nameJunk',
  name_ok: 'quality.reason.nameOk',
  earlier_junk: 'quality.reason.earlierJunk',
  repeat_lead: 'quality.reason.repeatLead',
  history_ok: 'quality.reason.historyOk',
  many_from_address: 'quality.reason.manyFromAddress',
  several_from_address: 'quality.reason.severalFromAddress',
  need_given: 'quality.reason.needGiven',
  need_missing: 'quality.reason.needMissing',
  consent_given: 'quality.reason.consentGiven',
  no_marketing: 'quality.reason.noMarketing',
  reply_only: 'quality.reason.replyOnly',
};

/** M18-06: the grade as a chip (word and colour, never colour alone). */
export function QualityChip(props: { quality: LeadQuality | null }) {
  const { t } = useI18n();
  if (!props.quality) return <span className="muted">{t('quality.notChecked')}</span>;
  return <StatusChip tone={GRADE_TONE[props.quality.grade] ?? 'info'}>{t(GRADE_KEY[props.quality.grade] ?? 'quality.grade.c')}</StatusChip>;
}

export function qualityLabel(t: (key: MessageKey) => string, quality: LeadQuality | null): string {
  return quality ? t(GRADE_KEY[quality.grade] ?? 'quality.grade.c') : '';
}

/** M18-06: the lead page's Quality card: grade, score, each check with its reason, Check again. */
export function QualityPanel(props: { quality: LeadQuality | null; canEdit: boolean; busy: boolean; timeZone: string; onCheck: () => void }) {
  const { t } = useI18n();
  const quality = props.quality;
  return (
    <div className="quality-panel">
      <p>
        <QualityChip quality={quality} /> {quality && <span className="muted">{t('quality.score', { score: quality.score })}</span>}
      </p>
      {quality?.review === 'pending' && <p className="quality-review">{t('quality.pendingText')}</p>}
      {quality?.review === 'approved' && <p className="muted">{t('quality.approvedBy', { name: quality.reviewedByName ?? '' })}</p>}
      {quality?.review === 'junk' && <p className="muted">{t('quality.junkBy', { name: quality.reviewedByName ?? '' })}</p>}
      {quality && (
        <ul className="quality-checks">
          {quality.checks.map((check) => (
            <li key={check.id} className={`quality-check ${check.result}`}>
              <Icon name={RESULT_ICON[check.result] ?? 'info'} size={16} />
              <span className="sr-only">{t(RESULT_KEY[check.result] ?? 'quality.result.info')}</span>
              <span>{REASON_KEY[check.reason] ? t(REASON_KEY[check.reason]!) : check.reason}</span>
            </li>
          ))}
        </ul>
      )}
      {quality?.checkedAt && <p className="muted">{t('quality.checkedAt', { at: formatDateTime(t, quality.checkedAt, props.timeZone) })}</p>}
      {props.canEdit && (
        <Button size="sm" icon="refresh" loading={props.busy} onClick={props.onCheck}>
          {t('quality.checkAgain')}
        </Button>
      )}
    </div>
  );
}
