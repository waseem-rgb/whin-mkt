'use client';

import type { CSSProperties } from 'react';

export type MessageChannel = 'email' | 'whatsapp' | 'sms' | 'push' | 'social' | 'landing_page';

export type MessagePreviewProps = {
  channel: MessageChannel;
  /** The template's fields, already filled in with sample data (plain text: shown as text, never HTML). */
  fields: Record<string, string>;
  buttons?: { type: 'quick_reply' | 'url' | 'phone'; text: string }[];
  brandName: string;
  logoUrl?: string | null;
  logoAlt?: string;
  /** The brand kit's colours (hex) and font stacks; the preview alone uses them. */
  colours?: { primary: string; background: string; text: string; buttonText: string };
  fonts?: { heading: string; body: string };
  /** Email: the brand kit's footer lines (sender, address, unsubscribe line). */
  footer?: string[];
  language: string;
  direction: 'ltr' | 'rtl';
  /** The words around the message: the preview's spoken name and the inbox line's words. */
  labels: { preview: string; subject: string; preheader: string; from: string };
  /** A small thumbnail for a gallery card (text clamped, no buttons). */
  compact?: boolean;
};

const HEX = /^#[0-9a-f]{6}$/i;

/**
 * M05-03: how a template looks on its channel — a WhatsApp chat bubble (header, body, footer,
 * buttons), an SMS bubble, a push notification, an email (inbox line, then the branded email with
 * the kit's footer), a social post or a landing page hero. Everything is text: values are never
 * read as HTML. The brand kit's colours and fonts apply inside the preview only.
 */
export function MessagePreview(props: MessagePreviewProps) {
  const { fields, channel } = props;
  const style = {
    '--kit-primary': props.colours && HEX.test(props.colours.primary) ? props.colours.primary : undefined,
    '--kit-background': props.colours && HEX.test(props.colours.background) ? props.colours.background : undefined,
    '--kit-text': props.colours && HEX.test(props.colours.text) ? props.colours.text : undefined,
    '--kit-button-text': props.colours && HEX.test(props.colours.buttonText) ? props.colours.buttonText : undefined,
    '--kit-heading-font': props.fonts?.heading,
    '--kit-body-font': props.fonts?.body,
  } as CSSProperties;
  const initial = [...props.brandName.trim()][0] ?? '•';
  const avatar = props.logoUrl ? <img className="mkt-msg-logo" src={props.logoUrl} alt={props.logoAlt ?? ''} /> : <span className="mkt-msg-avatar" aria-hidden="true">{initial}</span>;
  const buttons = !props.compact && props.buttons?.length ? props.buttons : [];
  return (
    <figure className={`mkt-msg mkt-msg-${channel}${props.compact ? ' is-compact' : ''}`} style={style} lang={props.language} dir={props.direction} aria-label={props.labels.preview}>
      {channel === 'whatsapp' && (
        <div className="mkt-msg-chat">
          <div className="mkt-msg-bubble">
            {fields.header && <p className="mkt-msg-header">{fields.header}</p>}
            <p className="mkt-msg-text">{fields.body}</p>
            {fields.footer && <p className="mkt-msg-footer">{fields.footer}</p>}
          </div>
          {buttons.length > 0 && (
            <ul className="mkt-msg-buttons">
              {buttons.map((button, index) => (
                <li key={`${button.text}-${index}`}>{button.text}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      {channel === 'sms' && (
        <div className="mkt-msg-chat">
          <p className="mkt-msg-sender">{props.brandName}</p>
          <div className="mkt-msg-bubble">
            <p className="mkt-msg-text">{fields.body}</p>
          </div>
        </div>
      )}
      {channel === 'push' && (
        <div className="mkt-msg-card mkt-msg-notification">
          {avatar}
          <div>
            <p className="mkt-msg-app">{props.brandName}</p>
            <p className="mkt-msg-title">{fields.title}</p>
            <p className="mkt-msg-text">{fields.body}</p>
          </div>
        </div>
      )}
      {channel === 'email' && (
        <div className="mkt-msg-email">
          <div className="mkt-msg-inbox-line">
            <p className="mkt-msg-from">
              <span className="sr-only">{props.labels.from}</span>
              {props.brandName}
            </p>
            <p className="mkt-msg-title">
              <span className="sr-only">{props.labels.subject}</span>
              {fields.subject}
            </p>
            {fields.preheader && (
              <p className="mkt-msg-preheader">
                <span className="sr-only">{props.labels.preheader}</span>
                {fields.preheader}
              </p>
            )}
          </div>
          {!props.compact && (
            <div className="mkt-msg-branded">
              <div className="mkt-msg-branded-head">{props.logoUrl ? <img className="mkt-msg-logo" src={props.logoUrl} alt={props.logoAlt ?? ''} /> : <strong>{props.brandName}</strong>}</div>
              <p className="mkt-msg-text">{fields.body}</p>
              {props.footer && props.footer.length > 0 && (
                <div className="mkt-msg-email-footer">
                  {props.footer.map((line, index) => (
                    <p key={index}>{line}</p>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
      {channel === 'social' && (
        <div className="mkt-msg-card mkt-msg-post">
          <div className="mkt-msg-post-head">
            {avatar}
            <p className="mkt-msg-app">{props.brandName}</p>
          </div>
          <p className="mkt-msg-text">{fields.body}</p>
        </div>
      )}
      {channel === 'landing_page' && (
        <div className="mkt-msg-landing">
          <p className="mkt-msg-headline">{fields.headline}</p>
          <p className="mkt-msg-text">{fields.body}</p>
          {fields.buttonText && <span className="mkt-msg-cta">{fields.buttonText}</span>}
        </div>
      )}
    </figure>
  );
}
