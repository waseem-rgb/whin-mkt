'use client';

import { Card } from '@whinora/whin-ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { api } from '@/lib/api-client';
import { fieldKey, type TemplateReview } from '@/lib/templates';
import { TemplateChecks, TemplatePreview } from './template-preview';

/**
 * M05-04: what the approver sees in the Inbox for a content.approval request — the preview on the
 * channel with the brand kit, the content checks, and what changed since the last approved version.
 */
export function ContentReview(props: { templateId: string; version: number }) {
  const { t } = useI18n();
  const [review, setReview] = useState<TemplateReview | null | 'failed'>(null);

  useEffect(() => {
    let live = true;
    void api<TemplateReview>(`/v1/templates/${props.templateId}/versions/${props.version}/review`).then((result) => {
      if (live) setReview(result.ok ? result.data : 'failed');
    });
    return () => {
      live = false;
    };
  }, [props.templateId, props.version]);

  if (review === null) return <Card title={t('templates.review.title')} icon="view"><p className="content-muted">{t('templates.loading')}</p></Card>;
  if (review === 'failed') return <Card title={t('templates.review.title')} icon="view"><p className="content-muted">{t('templates.review.failed')}</p></Card>;
  return (
    <>
      <Card title={t('templates.review.title')} icon="view" actions={<Link href={`/content/templates/${review.id}`}>{t('templates.review.open')}</Link>}>
        <TemplatePreview channel={review.channel} preview={review.preview} />
      </Card>
      <Card title={t('templates.check.title')} icon="security">
        <TemplateChecks channel={review.channel} preview={review.preview} />
      </Card>
      <Card title={review.approvedVersion ? t('templates.review.changes', { version: review.approvedVersion }) : t('templates.review.firstVersion')} icon="document">
        {review.approvedVersion === null ? (
          <p className="content-muted">{t('templates.review.noApproved')}</p>
        ) : review.changes.length === 0 ? (
          <p className="content-muted">{t('templates.review.noChanges')}</p>
        ) : (
          <div className="inbox-diff-wrap">
            <table className="inbox-diff">
              <thead>
                <tr>
                  <th scope="col">{t('templates.review.field')}</th>
                  <th scope="col">{t('templates.review.before', { version: review.approvedVersion })}</th>
                  <th scope="col">{t('templates.review.after', { version: review.version })}</th>
                </tr>
              </thead>
              <tbody>
                {review.changes.map((change) => (
                  <tr key={change.field}>
                    <th scope="row">{t(fieldKey(change.field))}</th>
                    <td className="inbox-before tpl-diff-text">
                      <bdi>{change.before ?? '—'}</bdi>
                    </td>
                    <td className="inbox-after tpl-diff-text">
                      <bdi>{change.after ?? '—'}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
