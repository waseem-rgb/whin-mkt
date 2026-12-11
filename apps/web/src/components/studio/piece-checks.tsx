'use client';

import { StatusChip } from '@whinora/whin-ui';
import { useI18n } from '@/i18n/i18n-provider';
import { type PieceChecks, problemCodeKey, violationKey } from '@/lib/studio';

/**
 * M23-01: the checks of a piece in words — the kind's fields and limits, the brand's banned words
 * and claims, the language's script. Pass when nothing blocks; each problem with its field or term.
 */
export function PieceChecksList(props: { checks: PieceChecks }) {
  const { t } = useI18n();
  const { checks } = props;
  const lines = [
    ...checks.problems.map((problem) => ({ id: `p-${problem.path}-${problem.code}`, block: true, text: t(problemCodeKey(problem.code), { field: problem.path }) })),
    ...checks.violations.map((item, index) => ({ id: `v-${index}`, block: item.severity === 'block', text: t(violationKey(item.code), { term: item.term }) })),
    ...(checks.languageOk ? [] : [{ id: 'lang', block: true, text: t('studio.violation.languageMismatch') }]),
  ];
  return (
    <div className="studio-checks">
      <p className="studio-inline">
        <StatusChip tone={checks.blocking ? 'error' : checks.warnings ? 'warning' : 'success'}>{t(checks.blocking ? 'studio.checks.blocked' : checks.warnings ? 'studio.checks.warnings' : 'studio.checks.pass')}</StatusChip>
        {checks.blocking > 0 && <span className="studio-muted">{t('studio.checks.blockingCount', { count: checks.blocking })}</span>}
      </p>
      {lines.length > 0 && (
        <ul className="studio-list">
          {lines.map((line) => (
            <li key={line.id}>
              <StatusChip tone={line.block ? 'error' : 'warning'}>{t(line.block ? 'studio.checks.mustFix' : 'studio.checks.consider')}</StatusChip> <bdi>{line.text}</bdi>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
