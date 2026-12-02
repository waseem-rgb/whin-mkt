'use client';

import { StatusChip } from '@whinora/whin-ui';
import { MessagePreview } from '@whinora/whin-ui/mkt';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { fileUrl } from '@/lib/content';
import { type Channel, footerLines, type Preview, violationText, warningText } from '@/lib/templates';
import { EmailFrame } from './email-frame';

/** M05-03: a template's preview on its channel, with the brand kit and the sample contact. */
export function TemplatePreview(props: { channel: Channel; preview: Preview; compact?: boolean }) {
  const { t } = useI18n();
  const { preview } = props;
  const brand = preview.brand;
  // M06-02: an email built from blocks is shown as the API rendered it.
  if (props.channel === 'email' && preview.body.blocks && preview.html) return <EmailFrame html={preview.html} title={t('templates.preview.label')} />;
  return (
    <MessagePreview
      channel={props.channel}
      fields={preview.rendered}
      buttons={preview.body.buttons}
      brandName={brand.brandName}
      logoUrl={brand.logos.light ? fileUrl(brand.logos.light.url) : null}
      logoAlt={brand.logos.light?.alt}
      colours={brand.colours}
      fonts={{ heading: brand.fonts.heading.stack, body: brand.fonts.body.stack }}
      footer={props.channel === 'email' ? footerLines(preview) : undefined}
      language={brand.language}
      direction={brand.direction}
      compact={props.compact}
      labels={{ preview: t('templates.preview.label'), subject: t('templates.field.subject'), preheader: t('templates.field.preheader'), from: t('templates.preview.from') }}
    />
  );
}

/** The content checks' findings: blocks first (they stop saving), then warnings; "all passed" otherwise. */
export function TemplateChecks(props: { channel: Channel; preview: Preview }) {
  const { t } = useI18n();
  const { preview } = props;
  const blocks = preview.violations.filter((violation) => violation.severity === 'block');
  const warns = [...preview.violations.filter((violation) => violation.severity === 'warn').map((violation) => violationText(t, violation, props.channel)), ...preview.warnings.map((warning) => warningText(t, warning))];
  if (!blocks.length && !warns.length && !preview.problems.length) {
    return (
      <p className="tpl-checks-ok">
        <StatusChip tone="success" icon="check">
          {t('templates.check.allPassed')}
        </StatusChip>
      </p>
    );
  }
  return (
    <ul className="tpl-checks" aria-label={t('templates.check.title')}>
      {preview.problems.map((problem) => (
        <li key={`p-${problem.field}-${problem.code}`}>
          <StatusChip tone="error">{t('templates.check.fix')}</StatusChip>
          <span>
            <strong>{t(`templates.field.${problem.field.replace(/^body\./, '').replace(/\.\d+.*$/, '')}` as MessageKey)}</strong> {problem.message}
          </span>
        </li>
      ))}
      {blocks.map((violation, index) => (
        <li key={`b-${index}`}>
          <StatusChip tone="error">{t('templates.check.blocks')}</StatusChip>
          <span>{violationText(t, violation, props.channel)}</span>
        </li>
      ))}
      {warns.map((text, index) => (
        <li key={`w-${index}`}>
          <StatusChip tone="warning">{t('templates.check.warning')}</StatusChip>
          <span>{text}</span>
        </li>
      ))}
    </ul>
  );
}
