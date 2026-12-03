// M09-02, M09-03, M09-04 rules without the database: the shape of a journey version, conditions,
// trigger matching (forms, pages, segments, stages, scores, purchases with decimal amounts) and
// when waits end in the company's time zone.
import { describe, expect, it } from 'vitest';
import { amountAtLeast, evaluate, nextLocalTime, orderedNodes, parseDefinition, triggerMatches, waitUntil, type ContactFacts } from './journey-definition.js';

const FORM = 'b1000000-0000-4000-8000-000000000001';
const TEMPLATE = 'c0f90000-0000-4000-8000-200000000002';

const welcome = {
  trigger: { kind: 'form_submitted', formId: FORM },
  entry: { reEntry: 'never' },
  start: 'a',
  nodes: [
    { id: 'a', type: 'send_email', position: { x: 0, y: 0 }, config: { templateId: TEMPLATE } },
    { id: 'b', type: 'wait', position: { x: 0, y: 100 }, config: { mode: 'duration', amount: 2, unit: 'days' } },
    { id: 'c', type: 'branch', position: { x: 0, y: 200 }, config: { condition: { kind: 'event', event: 'email_opened', happened: true } } },
    { id: 'd', type: 'send_whatsapp', position: { x: -100, y: 300 }, config: { template: 'diwali_whatsapp_greeting_en', language: 'en' } },
    { id: 'e', type: 'send_email', position: { x: 100, y: 300 }, config: { templateId: TEMPLATE } },
  ],
  edges: [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'c', to: 'd', branch: 'yes' },
    { from: 'c', to: 'e', branch: 'no' },
  ],
};

const facts = (over: Partial<ContactFacts> = {}): ContactFacts => ({ fields: { city: 'Pune' }, tags: ['VIP'], consents: { whatsapp: 'given' }, score: 40, events: new Set(['email_opened']), ...over });

describe('Journey definitions (M09-04)', () => {
  it('reads a complete journey and lists its steps yes before no', () => {
    const { definition, problems } = parseDefinition(welcome, true);
    expect(problems).toEqual([]);
    expect(definition.nodes[1]!.config).toEqual({ mode: 'duration', amount: 2, unit: 'days', quietHours: true });
    expect(orderedNodes(definition).map((item) => [item.node.id, item.depth, item.branch])).toEqual([
      ['a', 0, null],
      ['b', 0, null],
      ['c', 0, null],
      ['d', 1, 'yes'],
      ['e', 1, 'no'],
    ]);
  });

  it('refuses loops, unreachable steps, a missing start and duplicate paths (by path)', () => {
    const loop = parseDefinition({ ...welcome, edges: [...welcome.edges, { from: 'e', to: 'a' }] }, true);
    expect(loop.problems).toContainEqual({ field: 'definition.start', code: 'journey_has_loop' });
    const unreachable = parseDefinition({ ...welcome, edges: welcome.edges.slice(0, 2) }, true);
    expect(unreachable.problems).toContainEqual({ field: 'definition.nodes', code: 'journey_unreachable_step' });
    const noStart = parseDefinition({ ...welcome, start: undefined }, true);
    expect(noStart.problems).toContainEqual({ field: 'definition.start', code: 'journey_no_start' });
    const twice = parseDefinition({ ...welcome, edges: [...welcome.edges, { from: 'a', to: 'c' }] }, true);
    expect(twice.problems).toContainEqual({ field: 'definition.edges.4', code: 'journey_edge_duplicate' });
    expect(parseDefinition({ trigger: { kind: 'manual' }, nodes: [] }, true).problems).toContainEqual({ field: 'definition.nodes', code: 'journey_no_steps' });
    // A draft may be incomplete.
    expect(parseDefinition({ ...welcome, nodes: [{ id: 'a', type: 'send_email', config: {} }], edges: [] }, false).problems).toEqual([]);
    expect(parseDefinition({ ...welcome, nodes: [{ id: 'a', type: 'send_email', config: {} }], edges: [] }, true).problems).toContainEqual({ field: 'definition.nodes.0.config.templateId', code: 'field_required' });
  });

  it('checks step settings: webhooks https only, branch edges need yes / no, unknown types refused', () => {
    const bad = parseDefinition(
      {
        trigger: { kind: 'manual' },
        start: 'a',
        nodes: [
          { id: 'a', type: 'webhook', config: { url: 'http://hooks.example/x' } },
          { id: 'b', type: 'teleport', config: {} },
        ],
        edges: [],
      },
      true,
    );
    expect(bad.problems).toContainEqual({ field: 'definition.nodes.0.config.url', code: 'field_invalid' });
    expect(bad.problems).toContainEqual({ field: 'definition.nodes.1.type', code: 'invalid_choice' });
    const noBranch = parseDefinition({ ...welcome, edges: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'd' }] }, false);
    expect(noBranch.problems).toContainEqual({ field: 'definition.edges.2.branch', code: 'field_invalid' });
  });

  it('evaluates conditions on fields, consent, score, events and tags', () => {
    expect(evaluate({ kind: 'field', field: 'city', op: 'equals', value: 'pune' }, facts())).toBe(true);
    expect(evaluate({ kind: 'field', field: 'custom.birthday', op: 'is_set' }, facts())).toBe(false);
    expect(evaluate({ kind: 'consent', purpose: 'whatsapp', given: true }, facts())).toBe(true);
    expect(evaluate({ kind: 'consent', purpose: 'whatsapp', given: true }, facts({ consents: { whatsapp: 'withdrawn' } }))).toBe(false);
    expect(evaluate({ kind: 'score', op: 'gte', value: 40 }, facts())).toBe(true);
    expect(evaluate({ kind: 'event', event: 'email_opened', happened: true }, facts({ events: new Set() }))).toBe(false);
    expect(evaluate({ kind: 'tag', tag: 'vip', has: true }, facts())).toBe(true);
  });

  it('matches triggers to outbox events', () => {
    const data = (summary: Record<string, unknown>) => ({ summary });
    expect(triggerMatches({ kind: 'form_submitted', formId: FORM }, { type: 'form_submitted', data: data({ formId: FORM }) })).toBe(true);
    expect(triggerMatches({ kind: 'form_submitted', formId: FORM }, { type: 'form_submitted', data: data({ formId: 'other' }) })).toBe(false);
    expect(triggerMatches({ kind: 'form_submitted', formId: null }, { type: 'form_submitted', data: data({}) })).toBe(true);
    expect(triggerMatches({ kind: 'score_changed', atLeast: 50 }, { type: 'score_changed', data: { before: 40, after: 55 } })).toBe(true);
    expect(triggerMatches({ kind: 'score_changed', atLeast: 50 }, { type: 'score_changed', data: { before: 55, after: 60 } })).toBe(false);
    expect(triggerMatches({ kind: 'lead_stage_changed', stage: 'sql' }, { type: 'lead_stage_changed', data: { stage: 'sql', fromStage: 'mql', status: 'new', fromStatus: 'new' } })).toBe(true);
    expect(triggerMatches({ kind: 'lead_stage_changed', stage: 'won' }, { type: 'lead_stage_changed', data: { stage: 'sql', fromStage: 'sql', status: 'won', fromStatus: 'working' } })).toBe(true);
    expect(triggerMatches({ kind: 'crm_stage_changed', stage: 'Negotiation' }, { type: 'crm_stage_changed', data: { stage: 'negotiation' } })).toBe(true);
    expect(triggerMatches({ kind: 'purchase', source: 'finance', minAmount: '1000' }, { type: 'finance_purchase', data: { total: '1499.50' } })).toBe(true);
    expect(triggerMatches({ kind: 'purchase', source: 'finance', minAmount: '1000' }, { type: 'finance_purchase', data: { total: '999.99' } })).toBe(false);
    expect(triggerMatches({ kind: 'purchase', source: 'finance' }, { type: 'purchase', data: { amount: '5000' } })).toBe(false);
    expect(triggerMatches({ kind: 'whatsapp_replied' }, { type: 'whatsapp_replied', data: {} })).toBe(true);
  });

  it('compares money as decimals, never floats', () => {
    expect(amountAtLeast('0.3', '0.30')).toBe(true);
    expect(amountAtLeast('100000000000.0001', '100000000000')).toBe(true);
    expect(amountAtLeast('9.99', '10')).toBe(false);
  });

  it('ends waits after a duration or at the next local time (India and UAE)', () => {
    const from = new Date('2026-12-03T15:00:00Z'); // 20:30 in Kolkata, 19:00 in Dubai
    expect(waitUntil({ mode: 'duration', amount: 2, unit: 'days' }, from, 'Asia/Kolkata').toISOString()).toBe('2026-12-05T15:00:00.000Z');
    expect(waitUntil({ mode: 'duration', amount: 90, unit: 'minutes' }, from, 'Asia/Kolkata').toISOString()).toBe('2026-12-03T16:30:00.000Z');
    expect(waitUntil({ mode: 'until', time: '09:00' }, from, 'Asia/Kolkata').toISOString()).toBe('2026-12-04T03:30:00.000Z');
    expect(nextLocalTime(from, '21:00', 'Asia/Dubai').toISOString()).toBe('2026-12-03T17:00:00.000Z');
  });
});
