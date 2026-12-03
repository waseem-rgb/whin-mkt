'use client';

import { Button, Card, SelectField, StatusChip, SupportBanner } from '@whinora/whin-ui';
import { FLOW_NODE_HEIGHT, FlowCanvas, type FlowEdge, type FlowNode, type FlowPort } from '@whinora/whin-ui/mkt';
import { type DragEvent, useMemo, useState } from 'react';
import type { MessageKey } from '@/i18n/catalogue';
import { useI18n } from '@/i18n/i18n-provider';
import { directionOf } from '@/i18n/locale-basics';
import { type CheckProblem, type Definition, defaultConfig, type JourneyDetail, type JourneyNode, type JourneyOptions, newNodeId, nextOf, NODE_ICON, NODE_TYPES, type NodeType, type StepStats, TRIGGER_ICON } from '@/lib/journeys';
import { StepConfig, TriggerEditor } from './journey-editor';
import { nodeLabel, nodeSummary, triggerDetail, triggerLabel } from './journey-text';

const k = (value: string) => value as MessageKey;
/** The trigger is drawn as a card above the first step; connecting from it picks the first step. */
export const TRIGGER_NODE = '__trigger';
const STEP_Y = 150;

/** Is `target` reachable from `from` (so an edge target → from would make a loop)? */
function reaches(definition: Definition, from: string, target: string): boolean {
  const seen = new Set<string>();
  const queue = [from];
  while (queue.length) {
    const id = queue.shift()!;
    if (id === target) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    for (const edge of definition.edges) if (edge.from === id) queue.push(edge.to);
  }
  return false;
}

/** Connect `from` (on its port) to `to`. Each step has one way in, so `to` loses its old way in. */
export function connect(definition: Definition, from: string, port: FlowPort, to: string): Definition | 'loop' {
  if (from === TRIGGER_NODE) return { ...definition, start: to, edges: definition.edges.filter((edge) => edge.to !== to) };
  if (from === to || to === definition.start || reaches(definition, to, from)) return 'loop';
  const branch = port === 'next' ? undefined : port;
  const edges = definition.edges.filter((edge) => edge.to !== to && !(edge.from === from && (branch ? edge.branch === branch : !edge.branch)));
  edges.push({ from, to, ...(branch ? { branch } : {}) });
  return { ...definition, edges };
}

/** Remove a step; the step before it now leads to the step after it (not after an If / else). */
export function removeNode(definition: Definition, id: string): Definition {
  const node = definition.nodes.find((item) => item.id === id);
  const incoming = definition.edges.find((edge) => edge.to === id);
  const after = node && node.type !== 'branch' ? nextOf(definition, id) : null;
  const edges = definition.edges.filter((edge) => edge.from !== id && edge.to !== id);
  if (incoming && after) edges.push({ from: incoming.from, to: after, ...(incoming.branch ? { branch: incoming.branch } : {}) });
  return { ...definition, start: definition.start === id ? after : definition.start, nodes: definition.nodes.filter((item) => item.id !== id), edges };
}

/**
 * Add a step of a type. Dropped (`at`): it goes where it was dropped, connected to nothing (the first
 * step when the journey has none). Pressed: after the selected step (between it and its next step;
 * an If / else fills its first free side), or after the last step.
 */
export function addNode(definition: Definition, type: NodeType, selected: string | null, at?: { x: number; y: number }): { definition: Definition; id: string } {
  const id = newNodeId(definition, type);
  const node: JourneyNode = { id, type, position: at ?? { x: 0, y: 0 }, config: defaultConfig(type) };
  const nodes = [...definition.nodes, node];
  if (!definition.start) return { id, definition: { ...definition, start: id, nodes } };
  if (at) return { id, definition: { ...definition, nodes } };
  const ends = (item: JourneyNode) => item.type !== 'exit' && (item.type === 'branch' ? !nextOf(definition, item.id, 'yes') || !nextOf(definition, item.id, 'no') : !nextOf(definition, item.id));
  const picked = selected === TRIGGER_NODE ? null : definition.nodes.find((item) => item.id === selected && item.type !== 'exit');
  const after = picked ?? [...definition.nodes].reverse().find(ends);
  if (!after) {
    const lowest = Math.max(...definition.nodes.map((item) => item.position.y));
    node.position = { x: 0, y: lowest + STEP_Y };
    return { id, definition: { ...definition, nodes } };
  }
  let edges = definition.edges;
  let x = after.position.x;
  if (after.type === 'branch') {
    const side: 'yes' | 'no' | null = !nextOf(definition, after.id, 'yes') ? 'yes' : !nextOf(definition, after.id, 'no') ? 'no' : null;
    if (side) {
      edges = [...edges, { from: after.id, to: id, branch: side }];
      x += side === 'yes' ? -170 : 170;
    } else x += 340;
  } else {
    const next = nextOf(definition, after.id);
    edges = edges.filter((edge) => !(edge.from === after.id && !edge.branch));
    edges.push({ from: after.id, to: id });
    if (next && type !== 'exit') edges.push(type === 'branch' ? { from: id, to: next, branch: 'yes' } : { from: id, to: next });
    // The steps below make room for the new one.
    if (next) return { id, definition: { ...definition, edges, nodes: shiftBelow(nodes, after.position.y, id).map((item) => (item.id === id ? { ...item, position: { x, y: after.position.y + STEP_Y } } : item)) } };
  }
  node.position = { x, y: after.position.y + STEP_Y };
  return { id, definition: { ...definition, edges, nodes } };
}

function shiftBelow(nodes: JourneyNode[], y: number, except: string): JourneyNode[] {
  return nodes.map((item) => (item.id !== except && item.position.y > y ? { ...item, position: { ...item.position, y: item.position.y + STEP_Y } } : item));
}

/**
 * M09-01: the journey canvas. A palette of steps (drag onto the canvas, or press to add after the
 * selected step), the trigger and steps as cards with lines (yes / no for an If / else), each with
 * its numbers; the selected step's settings beside it. Problems from "Check" sit on their steps.
 * The page keeps the working definition and saves it (a live journey saves as a new version).
 */
export function JourneyCanvas(props: {
  journey: JourneyDetail;
  options: JourneyOptions;
  definition: Definition;
  stats: Map<string, StepStats>;
  readOnly: boolean;
  problems: CheckProblem[];
  onChange: (definition: Definition) => void;
}) {
  const { t, locale } = useI18n();
  const { definition, readOnly } = props;
  const [selected, setSelected] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const notes = props.journey.originDetail?.steps ?? {};
  const categories = props.journey.originDetail?.categories ?? {};
  const brandId = props.journey.brand.id;

  const byNode = useMemo(() => {
    const map = new Map<string, CheckProblem[]>();
    for (const problem of props.problems) {
      const id = problem.nodeId ?? (/^definition\.trigger/.test(problem.field) ? TRIGGER_NODE : null);
      if (id) map.set(id, [...(map.get(id) ?? []), problem]);
    }
    return map;
  }, [props.problems]);
  const errors = useMemo(() => Object.fromEntries(props.problems.map((problem) => [problem.field, problem.message])), [props.problems]);

  const statsLine = (stats: StepStats | undefined) => {
    if (!stats || stats.reached === 0) return undefined;
    const parts = [t('journeys.stats.reached', { n: stats.reached })];
    if (stats.waiting) parts.push(t('journeys.stats.waiting', { n: stats.waiting }));
    if (stats.blocked) parts.push(t('journeys.stats.blocked', { n: stats.blocked }));
    if (stats.failed) parts.push(t('journeys.stats.failed', { n: stats.failed }));
    return parts.join(' · ');
  };
  const badgesOf = (id: string): FlowNode['badges'] => {
    const found = byNode.get(id) ?? [];
    const toFill = found.filter((problem) => problem.code === 'field_required').length;
    const wrong = found.length - toFill;
    return [...(toFill ? [{ text: t('journeys.canvas.toFill'), tone: 'warning' as const }] : []), ...(wrong ? [{ text: t('journeys.canvas.toFix', { n: wrong }), tone: 'error' as const }] : [])];
  };

  const start = definition.nodes.find((node) => node.id === definition.start);
  const top = start?.position ?? { x: 0, y: definition.nodes.length ? Math.min(...definition.nodes.map((node) => node.position.y)) : 0 };
  const nodes: FlowNode[] = [
    {
      id: TRIGGER_NODE,
      kind: 'trigger',
      x: top.x,
      y: top.y - STEP_Y,
      title: triggerLabel(t, definition.trigger.kind),
      subtitle: triggerDetail(t, definition.trigger, props.options),
      icon: TRIGGER_ICON[definition.trigger.kind],
      ports: ['next'],
      movable: false,
      badges: badgesOf(TRIGGER_NODE),
      invalid: byNode.has(TRIGGER_NODE),
      stats: props.journey.counts.total ? t('journeys.stats.reached', { n: props.journey.counts.total }) : undefined,
    },
    ...definition.nodes.map(
      (node): FlowNode => ({
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        title: nodeLabel(t, node.type),
        subtitle: nodeSummary(t, node, props.options) || undefined,
        icon: NODE_ICON[node.type],
        ports: node.type === 'branch' ? ['yes', 'no'] : node.type === 'exit' ? [] : ['next'],
        badges: [...(categories[node.id] ? [{ text: t(k(`journeys.canvas.badge.${categories[node.id]}`)), tone: 'info' as const }] : []), ...(badgesOf(node.id) ?? [])],
        invalid: (byNode.get(node.id) ?? []).some((problem) => problem.code !== 'field_required'),
        stats: statsLine(props.stats.get(node.id)),
      }),
    ),
  ];
  const edges: FlowEdge[] = [...(definition.start ? [{ from: TRIGGER_NODE, to: definition.start, port: 'next' as const }] : []), ...definition.edges.map((edge) => ({ from: edge.from, to: edge.to, port: edge.branch ?? ('next' as const) }))];

  const change = (next: Definition) => {
    setNotice(null);
    props.onChange(next);
  };
  const setNode = (id: string, update: (node: JourneyNode) => JourneyNode) => change({ ...definition, nodes: definition.nodes.map((node) => (node.id === id ? update(node) : node)) });
  const add = (type: NodeType, at?: { x: number; y: number }) => {
    const result = addNode(definition, type, selected, at);
    change(result.definition);
    setSelected(result.id);
  };
  const remove = (id: string) => {
    if (id === TRIGGER_NODE) return;
    change(removeNode(definition, id));
    setSelected(null);
  };
  const link = (from: string, port: FlowPort, to: string) => {
    if (to === TRIGGER_NODE) return;
    const next = connect(definition, from, port, to);
    if (next === 'loop') return setNotice(t('journeys.canvas.loop'));
    change(next);
  };
  const setNext = (from: string, to: string, branch?: 'yes' | 'no') => {
    if (!to) return change({ ...definition, edges: definition.edges.filter((edge) => !(edge.from === from && (branch ? edge.branch === branch : !edge.branch))) });
    link(from, branch ?? 'next', to);
  };

  const node = definition.nodes.find((item) => item.id === selected);
  const index = node ? definition.nodes.indexOf(node) : -1;
  const choices = (except: string) => [{ value: '', label: t('journeys.editor.endHere') }, ...definition.nodes.filter((item) => item.id !== except).map((item) => ({ value: item.id, label: `${definition.nodes.indexOf(item) + 1}. ${nodeLabel(t, item.type)}` }))];

  return (
    <div className={readOnly ? 'journey-board journey-board-readonly' : 'journey-board'}>
      {!readOnly && (
        <div className="journey-palette" role="group" aria-label={t('journeys.canvas.palette')}>
          <h3>{t('journeys.canvas.palette')}</h3>
          <p className="muted">{t('journeys.canvas.paletteHelp')}</p>
          <div className="journey-palette-items">
            {NODE_TYPES.map((type) => (
              <Button
                key={type}
                size="sm"
                variant="tertiary"
                icon={NODE_ICON[type]}
                draggable
                onDragStart={(event: DragEvent<HTMLButtonElement>) => {
                  event.dataTransfer.setData('text/plain', type);
                  event.dataTransfer.effectAllowed = 'copy';
                }}
                onClick={() => add(type)}
              >
                {nodeLabel(t, type)}
              </Button>
            ))}
          </div>
        </div>
      )}
      <div className="journey-board-main">
        {notice && <SupportBanner tone="warning" title={t('journeys.canvas.notConnected')} text={notice} />}
        <FlowCanvas
          label={t('journeys.canvas.label')}
          nodes={nodes}
          edges={edges}
          selected={selected}
          readOnly={readOnly}
          rtl={directionOf(locale) === 'rtl'}
          labels={{
            zoomIn: t('journeys.canvas.zoomIn'),
            zoomOut: t('journeys.canvas.zoomOut'),
            fit: t('journeys.canvas.fit'),
            yes: t('journeys.canvas.yes'),
            no: t('journeys.canvas.no'),
            keyboardHelp: t(readOnly ? 'journeys.canvas.keyboardReadOnly' : 'journeys.canvas.keyboardHelp'),
            port: (port) => t(k(`journeys.canvas.port.${port}`)),
          }}
          overlay={definition.nodes.length === 0 && !readOnly ? <p className="journey-board-empty">{t('journeys.canvas.empty')}</p> : undefined}
          onSelect={setSelected}
          onMove={(id, x, y) => id !== TRIGGER_NODE && setNode(id, (item) => ({ ...item, position: { x, y } }))}
          onConnect={link}
          onDelete={remove}
          onDrop={(value, x, y) => (NODE_TYPES as readonly string[]).includes(value) && add(value as NodeType, { x, y: Math.max(y, top.y - STEP_Y + FLOW_NODE_HEIGHT) })}
        />
      </div>
      <aside className="journey-inspector" aria-label={t('journeys.canvas.inspector')}>
        {selected === TRIGGER_NODE ? (
          readOnly ? (
            <Card title={t('journeys.detail.trigger')}>
              <p>{`${triggerLabel(t, definition.trigger.kind)} · ${triggerDetail(t, definition.trigger, props.options)}`}</p>
            </Card>
          ) : (
            <TriggerEditor definition={definition} options={props.options} brandId={brandId} errors={errors} onChange={change} />
          )
        ) : node ? (
          <Card
            title={t('journeys.editor.stepLabel', { n: index + 1, type: nodeLabel(t, node.type) })}
            actions={
              !readOnly && (
                <Button size="sm" variant="tertiary" icon="delete" onClick={() => remove(node.id)}>
                  {t('journeys.canvas.delete')}
                </Button>
              )
            }
          >
            <div className="journey-stack">
              {categories[node.id] && <StatusChip tone="info">{t(k(`journeys.canvas.category.${categories[node.id]}`))}</StatusChip>}
              {notes[node.id] && (
                <div className="journey-note">
                  <strong>{t('journeys.canvas.note')}</strong>
                  <p>{notes[node.id]}</p>
                </div>
              )}
              {(byNode.get(node.id) ?? []).length > 0 && (
                <ul className="journey-problems">
                  {byNode.get(node.id)!.map((problem) => (
                    <li key={problem.field + problem.code}>{problem.message}</li>
                  ))}
                </ul>
              )}
              {readOnly ? (
                <p>{nodeSummary(t, node, props.options)}</p>
              ) : (
                <>
                  <StepConfig node={node} index={index} options={props.options} brandId={brandId} errors={errors} onConfig={(patch) => setNode(node.id, (item) => ({ ...item, config: { ...item.config, ...patch } }))} />
                  {node.type === 'branch' ? (
                    <div className="journey-grid">
                      <SelectField label={t('journeys.editor.ifYes')} value={nextOf(definition, node.id, 'yes') ?? ''} options={choices(node.id)} onChange={(event) => setNext(node.id, event.target.value, 'yes')} />
                      <SelectField label={t('journeys.editor.ifNo')} value={nextOf(definition, node.id, 'no') ?? ''} options={choices(node.id)} onChange={(event) => setNext(node.id, event.target.value, 'no')} />
                    </div>
                  ) : node.type !== 'exit' ? (
                    <SelectField label={t('journeys.editor.next')} value={nextOf(definition, node.id) ?? ''} options={choices(node.id)} onChange={(event) => setNext(node.id, event.target.value)} />
                  ) : null}
                  {definition.start !== node.id && (
                    <Button size="sm" onClick={() => link(TRIGGER_NODE, 'next', node.id)}>
                      {t('journeys.canvas.makeFirst')}
                    </Button>
                  )}
                </>
              )}
            </div>
          </Card>
        ) : (
          <Card title={t('journeys.canvas.inspector')}>
            <p className="muted">{t(readOnly ? 'journeys.canvas.selectHintReadOnly' : 'journeys.canvas.selectHint')}</p>
          </Card>
        )}
      </aside>
    </div>
  );
}
