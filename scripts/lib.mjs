// Shared helpers for the tracker and workflow commands. No dependencies (Node 22+).
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const STORIES = join(ROOT, 'tracker', 'stories.json');
export const today = () => new Date().toISOString().slice(0, 10);

export function load() { return JSON.parse(readFileSync(STORIES, 'utf8')); }
export function save(data) { writeFileSync(STORIES, JSON.stringify(data, null, 1) + '\n'); writeTrackerMd(data); }

export const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
export function fail(msg) { console.error('✗ ' + msg); process.exit(1); }
export function ok(msg) { console.log('✓ ' + msg); }

export function git(cmd, { quiet = false } = {}) {
  try { return execSync('git ' + cmd, { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim(); }
  catch (e) { if (!quiet) console.warn('  (git) ' + (e.stderr?.toString().trim() || e.message)); return null; }
}
export const inGit = () => git('rev-parse --is-inside-work-tree', { quiet: true }) === 'true';

/** Commit tracker (and review) changes so branches can be switched cleanly. */
export function commitTracker(msg) {
  if (!inGit()) return;
  git('add -- ' + ['tracker', 'docs/reviews'].filter((d) => existsSync(join(ROOT, d))).join(' '), { quiet: true });
  if (git('diff --cached --quiet', { quiet: true }) === null) git(`commit -q -m "${msg.replace(/"/g, "'")}"`, { quiet: true });
}

export function findStory(data, id) {
  const s = data.stories.find((x) => x.id.toLowerCase() === String(id || '').toLowerCase());
  if (!s) fail(`No story "${id}". See tracker/TRACKER.md for ids.`);
  return s;
}
export function findModule(data, id) {
  const m = data.modules.find((x) => x.id.toLowerCase() === String(id || '').toLowerCase());
  if (!m) fail(`No module "${id}".`);
  return m;
}
export const storiesOf = (data, mid) => data.stories.filter((s) => s.module === mid);

/** The module gate: every module before this one must be Done. */
export function gateFor(data, mid) {
  const idx = data.modules.findIndex((m) => m.id === mid);
  return data.modules.slice(0, idx).filter((m) => m.status !== 'Done');
}

export function summary(data) {
  const total = data.stories.length;
  const by = {};
  for (const s of data.stories) by[s.status] = (by[s.status] || 0) + 1;
  const done = by['Done'] || 0;
  return { total, done, pct: Math.round((done / total) * 100), by };
}

function bar(pct, w = 10) { const f = Math.round((pct / 100) * w); return '█'.repeat(f) + '░'.repeat(w - f); }

export function writeTrackerMd(data) {
  const s = summary(data);
  const lines = [];
  lines.push('# WHIN-MKT build tracker', '');
  lines.push('_Generated from `tracker/stories.json` by `npm run tracker`. Do not edit by hand — use the `npm run story` / `npm run module` commands._', '');
  lines.push(`**Progress:** ${s.done} of ${s.total} stories done (${s.pct}%) · ` + data.statuses.story.map((k) => `${k}: ${s.by[k] || 0}`).join(' · '), '');
  lines.push('## Modules', '', '| Module | Name | Phase | Status | Stories done | Progress | Review | Hand test |', '| --- | --- | --- | --- | --- | --- | --- | --- |');
  for (const m of data.modules) {
    const st = storiesOf(data, m.id); const d = st.filter((x) => x.status === 'Done').length; const pct = Math.round((d / st.length) * 100);
    const rev = existsSync(join(ROOT, 'docs', 'reviews', `${m.id}-review.md`)) ? `[review](../docs/reviews/${m.id}-review.md)` : '—';
    const ht = existsSync(join(ROOT, m.handTest)) ? `[guide](../${m.handTest})` : '—';
    lines.push(`| ${m.id} | ${m.name}${m.subModules.length ? ' [' + m.subModules.join(', ') + ']' : ''} | ${m.phase} | ${m.status} | ${d}/${st.length} | ${bar(pct)} ${pct}% | ${rev} | ${ht} |`);
  }
  for (const m of data.modules) {
    lines.push('', `## ${m.id} · ${m.name} — ${m.status}`, '', `${m.summary}`, '', '| Story | Title | Priority | Size | Status | Branch | Done |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const x of storiesOf(data, m.id)) lines.push(`| ${x.id} | ${x.title} | ${x.priority} | ${x.size} | ${x.status} | ${x.branch ? '`' + x.branch + '`' : ''} | ${x.doneAt || ''} |`);
  }
  writeFileSync(join(ROOT, 'tracker', 'TRACKER.md'), lines.join('\n') + '\n');
}
