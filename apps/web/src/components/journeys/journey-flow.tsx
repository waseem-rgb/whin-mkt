'use client';

import { Icon } from '@whinora/whin-ui';
import type { ReactNode } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { type Definition, type JourneyNode, type JourneyOptions, NODE_ICON, nextOf, type StepStats, TRIGGER_ICON } from '@/lib/journeys';
import { nodeLabel, nodeSummary, triggerDetail, triggerLabel } from './journey-text';

/**
 * The journey as a tree (M09-04): the trigger on top, then each step with its counts; an If / else
 * splits into its yes and no paths side by side. Read-only; the canvas comes with M09-01.
 */
export function JourneyFlow(props: { definition: Definition; stats: Map<string, StepStats>; options: JourneyOptions | null; entered: number }) {
  const { t } = useI18n();
  const { definition } = props;

  const statLine = (stats: StepStats | undefined): ReactNode => {
    if (!stats || stats.reached === 0) return null;
    const parts = [t('journeys.stats.reached', { n: stats.reached })];
    if (stats.waiting) parts.push(t('journeys.stats.waiting', { n: stats.waiting }));
    if (stats.blocked) parts.push(t('journeys.stats.blocked', { n: stats.blocked }));
    if (stats.failed) parts.push(t('journeys.stats.failed', { n: stats.failed }));
    return <span className="journey-node-stat num">{parts.join(' · ')}</span>;
  };

  const card = (node: JourneyNode) => (
    <div className="journey-node" data-type={node.type} key={node.id}>
      <Icon name={NODE_ICON[node.type]} size={18} />
      <div className="journey-node-text">
        <div className="journey-node-title">{nodeLabel(t, node.type)}</div>
        <div className="journey-node-detail">
          <bdi>{nodeSummary(t, node, props.options)}</bdi>
        </div>
      </div>
      {statLine(props.stats.get(node.id))}
    </div>
  );

  const chain = (first: string | null, seen: Set<string>): ReactNode[] => {
    const out: ReactNode[] = [];
    let id = first;
    while (id && !seen.has(id)) {
      seen.add(id);
      const node = definition.nodes.find((item) => item.id === id);
      if (!node) break;
      out.push(<div className="journey-link" key={`${id}-link`} aria-hidden="true" />, card(node));
      if (node.type === 'branch') {
        const yes = nextOf(definition, node.id, 'yes');
        const no = nextOf(definition, node.id, 'no');
        const count = (next: string | null) => (next ? (props.stats.get(next)?.reached ?? 0) : 0);
        out.push(
          <div className="journey-branch" key={`${id}-branch`}>
            <div>
              <span className="journey-branch-label">{t('journeys.branch.yes', { n: count(yes) })}</span>
              {yes ? chain(yes, seen) : <span className="journey-end">{t('journeys.detail.end')}</span>}
            </div>
            <div>
              <span className="journey-branch-label">{t('journeys.branch.no', { n: count(no) })}</span>
              {no ? chain(no, seen) : <span className="journey-end">{t('journeys.detail.end')}</span>}
            </div>
          </div>,
        );
        return out;
      }
      if (node.type === 'exit') return out;
      id = nextOf(definition, node.id);
    }
    out.push(<div className="journey-link" key="end-link" aria-hidden="true" />, <span className="journey-end" key="end">{t('journeys.detail.end')}</span>);
    return out;
  };

  const loose = definition.nodes.filter((node) => {
    const reached = new Set<string>();
    const walk = (id: string | null) => {
      while (id && !reached.has(id)) {
        reached.add(id);
        const item = definition.nodes.find((n) => n.id === id);
        if (item?.type === 'branch') {
          walk(nextOf(definition, item.id, 'yes'));
          walk(nextOf(definition, item.id, 'no'));
          return;
        }
        id = item ? nextOf(definition, item.id) : null;
      }
    };
    walk(definition.start);
    return !reached.has(node.id);
  });

  return (
    <div className="journey-canvas">
      <div className="journey-node trigger">
        <Icon name={TRIGGER_ICON[definition.trigger.kind]} size={18} />
        <div className="journey-node-text">
          <div className="journey-node-title">{triggerLabel(t, definition.trigger.kind)}</div>
          <div className="journey-node-detail">
            <bdi>{triggerDetail(t, definition.trigger, props.options)}</bdi>
          </div>
        </div>
        {props.entered > 0 && <span className="journey-node-stat num">{t('journeys.stats.reached', { n: props.entered })}</span>}
      </div>
      {definition.nodes.length === 0 ? <p className="muted journey-empty">{t('journeys.detail.noSteps')}</p> : chain(definition.start, new Set())}
      {loose.length > 0 && <div className="journey-loose">{loose.map(card)}</div>}
    </div>
  );
}
