import { test } from 'node:test';
import assert from 'node:assert/strict';
import { load, gateFor, summary } from '../scripts/lib.mjs';

const data = load();

test('story ids are unique and well formed', () => {
  const ids = data.stories.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) assert.match(id, /^M\d{2}-\d{2}$/);
});

test('every story belongs to a module, has a valid status and acceptance criteria', () => {
  const mods = new Set(data.modules.map((m) => m.id));
  for (const s of data.stories) {
    assert.ok(mods.has(s.module), `${s.id} module`);
    assert.ok(data.statuses.story.includes(s.status), `${s.id} status ${s.status}`);
    assert.ok(Array.isArray(s.acceptance) && s.acceptance.length > 0, `${s.id} acceptance`);
    assert.ok(['Must', 'Should', 'Could'].includes(s.priority), `${s.id} priority`);
  }
});

test('every module has stories and a valid status', () => {
  for (const m of data.modules) {
    assert.ok(data.stories.some((s) => s.module === m.id), `${m.id} has stories`);
    assert.ok(data.statuses.module.includes(m.status), `${m.id} status`);
  }
});

test('Done stories have a done date', () => {
  for (const s of data.stories.filter((x) => x.status === 'Done')) assert.ok(s.doneAt, `${s.id} doneAt`);
});

test('module gate blocks later modules until earlier ones are done', () => {
  const later = data.modules[1].id;
  const open = gateFor(data, later);
  if (data.modules[0].status !== 'Done') assert.ok(open.some((m) => m.id === data.modules[0].id));
});

test('summary counts add up', () => {
  const s = summary(data);
  assert.equal(Object.values(s.by).reduce((a, b) => a + b, 0), s.total);
});
