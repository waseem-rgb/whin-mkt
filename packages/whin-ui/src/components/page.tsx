'use client';

import { createContext, useContext, type ElementType, type ReactNode } from 'react';
import { cx } from '../cx';
import { Icon, type IconName } from '../icons';
import { useUiLabels } from '../labels';
import { Badge } from './chips';

export type Crumb = { label: string; href?: string };

/** Breadcrumbs with a chevron separator that mirrors in Arabic; the last one is the page itself. */
export function Breadcrumbs(props: { items: Crumb[]; linkAs?: ElementType }) {
  const labels = useUiLabels();
  const Link = props.linkAs ?? 'a';
  return (
    <nav className="breadcrumbs" aria-label={labels.breadcrumbs}>
      <ol>
        {props.items.map((crumb, index) => {
          const last = index === props.items.length - 1;
          return (
            <li key={`${index}-${crumb.label}`}>
              {crumb.href && !last ? (
                <Link href={crumb.href}>{crumb.label}</Link>
              ) : (
                <span aria-current={last ? 'page' : undefined}>{crumb.label}</span>
              )}
              {!last && <Icon name="next" size={14} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

const BelowPageHeader = createContext<ReactNode>(null);

/**
 * What every PageHeader (or a record's ProfileHeader) inside draws right after itself, such as a
 * frame's strip of sub-pages:
 * handbook §5 orders breadcrumbs → H1 → actions → strip → content.
 */
export function PageHeaderBelow(props: { content: ReactNode; children: ReactNode }) {
  return (
    <BelowPageHeader.Provider value={props.content}>{props.children}</BelowPageHeader.Provider>
  );
}

/**
 * The page anatomy (handbook §5): breadcrumbs → H1 (optional count badge) and a one-line subtitle
 * → the primary action on the end side, outline secondaries and an Actions menu.
 */
export function PageHeader(props: {
  title: string;
  breadcrumbs?: Crumb[];
  count?: number;
  subtitle?: ReactNode;
  actions?: ReactNode;
  linkAs?: ElementType;
}) {
  const below = useContext(BelowPageHeader);
  return (
    <>
      <header className="page-header">
        <div className="page-header-text">
          {props.breadcrumbs && props.breadcrumbs.length > 0 && (
            <Breadcrumbs items={props.breadcrumbs} linkAs={props.linkAs} />
          )}
          <div className="page-title">
            <h1>{props.title}</h1>
            {props.count !== undefined && <Badge count={props.count} />}
          </div>
          {props.subtitle && <p className="muted">{props.subtitle}</p>}
        </div>
        {props.actions && <div className="page-actions">{props.actions}</div>}
      </header>
      {below}
    </>
  );
}

export type Fact = { id: string; icon: IconName; value: ReactNode; ltr?: boolean };

/**
 * A record profile's header card (handbook §10): avatar or icon, name, subtitle, key facts with
 * icons, status chip and the primary Actions menu.
 */
export function ProfileHeader(props: {
  avatar: ReactNode;
  name: string;
  subtitle?: ReactNode;
  facts?: Fact[];
  status?: ReactNode;
  actions?: ReactNode;
}) {
  const below = useContext(BelowPageHeader);
  return (
    <>
      <section className="card profile-header" aria-label={props.name}>
        {props.avatar}
        <div className="profile-main">
          <h1 className="h2">{props.name}</h1>
          {props.subtitle && <p className="muted small">{props.subtitle}</p>}
          {props.facts && props.facts.length > 0 && (
            <ul className="profile-facts">
              {props.facts.map((fact) => (
                <li key={fact.id}>
                  <Icon name={fact.icon} size={14} />
                  <span className={cx(fact.ltr && 'ltr')}>{fact.value}</span>
                </li>
              ))}
            </ul>
          )}
          {props.status && <div>{props.status}</div>}
        </div>
        {/* On phones the actions take their own row under the name, so they never squeeze it. */}
        {props.actions && <div className="profile-actions">{props.actions}</div>}
      </section>
      {below}
    </>
  );
}

export type FactItem = { id: string; label: string; value?: ReactNode; ltr?: boolean };

/** Caption-label / value pairs in two columns; an empty value shows an em dash. */
export function FactList(props: { facts: FactItem[]; className?: string }) {
  return (
    <dl className={cx('fact-list', props.className)}>
      {props.facts.map((fact) => {
        const empty = fact.value === undefined || fact.value === null || fact.value === '';
        return (
          <div key={fact.id}>
            <dt>{fact.label}</dt>
            {/* An identifier stays left to right inside, but the value keeps the page's side. */}
            <dd>
              {empty ? '—' : fact.ltr ? <span className="ltr">{fact.value}</span> : fact.value}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

/**
 * An amount exactly as the server sent it (the screen never rounds or recalculates): tabular,
 * left to right, currency always shown. Negative amounts: minus in --error, or brackets in
 * formal reports.
 */
export function Amount(props: {
  value: string;
  currency: string;
  showCurrency?: boolean;
  brackets?: boolean;
  className?: string;
}) {
  const negative = props.value.trim().startsWith('-');
  const digits = negative && props.brackets ? `(${props.value.trim().slice(1)})` : props.value;
  return (
    <span
      className={cx(
        'money',
        'num',
        'ltr',
        negative && !props.brackets && 'negative',
        props.className,
      )}
    >
      {(props.showCurrency ?? true) && <span className="currency">{props.currency}</span>}
      <span className="amount">{digits}</span>
    </span>
  );
}
