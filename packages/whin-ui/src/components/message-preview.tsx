import type { ReactNode } from 'react';
import { cx } from '../cx';

/**
 * CUS-05: how an email will look in the inbox: From, Subject, then the message under the
 * company's name. `dir` follows the language of the wording (Arabic is shown right to left)
 * whatever the language of the screen is.
 */
export function EmailPreview(props: {
  label: string;
  fromLabel: string;
  from: string;
  subjectLabel: string;
  subject: string;
  companyName: string;
  dir: 'ltr' | 'rtl';
  lang: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure className={cx('email-preview', props.className)} aria-label={props.label}>
      <dl className="email-preview-head">
        <dt>{props.fromLabel}</dt>
        <dd>
          <bdi>{props.from}</bdi>
        </dd>
        <dt>{props.subjectLabel}</dt>
        <dd className="email-preview-subject" dir={props.dir} lang={props.lang}>
          {props.subject}
        </dd>
      </dl>
      <div className="email-preview-body" dir={props.dir} lang={props.lang}>
        <p className="email-preview-brand">{props.companyName}</p>
        {props.children}
      </div>
    </figure>
  );
}

/**
 * The "View document" button as it sits in an email. With `href` it is a real link (opened in a
 * new tab, with `title` as its tooltip); without, it is shown disabled, not a dead link.
 */
export function PreviewButton(props: { children: ReactNode; href?: string; title?: string }) {
  if (props.href) {
    return (
      <a
        className="preview-button"
        href={props.href}
        title={props.title}
        target="_blank"
        rel="noopener noreferrer"
      >
        {props.children}
      </a>
    );
  }
  return (
    <span className="preview-button" aria-disabled="true" title={props.title}>
      {props.children}
    </span>
  );
}

/** CUS-05: a WhatsApp message as a chat bubble. */
export function ChatBubble(props: {
  label: string;
  dir: 'ltr' | 'rtl';
  lang: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <figure className={cx('chat-preview', props.className)} aria-label={props.label}>
      <div className="chat-bubble" dir={props.dir} lang={props.lang}>
        {props.children}
      </div>
    </figure>
  );
}
