// npm run module -- <status|review|close> <Mxx>
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { load, save, findModule, storiesOf, today, git, inGit, commitTracker, fail, ok, ROOT } from './lib.mjs';

const [cmd, id] = process.argv.slice(2);
const data = load();
const passed = (file) => existsSync(file) && /^Result:\s*Passed\b/im.test(readFileSync(file, 'utf8'));

switch (cmd) {
  case 'status': {
    const m = findModule(data, id);
    console.log(`${m.id} · ${m.name} — ${m.status}`);
    for (const s of storiesOf(data, m.id)) console.log(`  ${s.id}  ${s.status.padEnd(11)} ${s.title}`);
    const rv = join(ROOT, 'docs', 'reviews', `${m.id}-review.md`);
    console.log(`Review:    ${existsSync(rv) ? (passed(rv) ? 'Passed' : 'Open') : 'not started'}`);
    console.log(`Hand test: ${existsSync(join(ROOT, m.handTest)) ? (passed(join(ROOT, m.handTest)) ? 'Passed' : 'Open') : 'missing'} (${m.handTest})`);
    break;
  }
  case 'review': {
    const m = findModule(data, id);
    const st = storiesOf(data, m.id);
    const notBuilt = st.filter((s) => !['Built', 'In review', 'Done'].includes(s.status));
    if (notBuilt.length) fail(`Cannot review ${m.id}: not built yet → ${notBuilt.map((s) => `${s.id} (${s.status})`).join(', ')}`);
    if (!existsSync(join(ROOT, m.handTest))) fail(`Hand-test guide missing: ${m.handTest} (copy docs/testing/_TEMPLATE.md).`);
    mkdirSync(join(ROOT, 'docs', 'reviews'), { recursive: true });
    const file = join(ROOT, 'docs', 'reviews', `${m.id}-review.md`);
    if (!existsSync(file)) {
      const checklist = readFileSync(join(ROOT, 'docs', 'REVIEW_CHECKLIST.md'), 'utf8').replace(/^# .*\n/, '');
      const body = [
        `# ${m.id} · ${m.name} — module review`, '',
        'Result: Pending', '',
        `| | |\n| --- | --- |\n| Reviewer | |\n| Started | ${today()} |\n| Commit | ${inGit() ? git('rev-parse --short HEAD', { quiet: true }) : ''} |\n| Hand-test guide | [${m.handTest}](../../${m.handTest}) |`, '',
        '## Stories in this module', '', '| Story | Title | Status |', '| --- | --- | --- |',
        ...st.map((s) => `| ${s.id} | ${s.title} | ${s.status} |`), '',
        checklist.trim(), '',
        '## Issues', '', '| # | Story | Severity (Blocker/Major/Minor) | Issue | Fixed in | Status |', '| --- | --- | --- | --- | --- | --- |', '| 1 | | | | | |', '',
        '## Decision', '', 'Change the line at the top to `Result: Passed` only when no Blocker or Major issue is open and the hand test has passed.', ''
      ].join('\n');
      writeFileSync(file, body);
    }
    st.forEach((s) => { if (s.status === 'Built') s.status = 'In review'; });
    m.status = 'In review'; m.review = `docs/reviews/${m.id}-review.md`;
    save(data); commitTracker(`${m.id}: review opened`);
    ok(`Review opened: docs/reviews/${m.id}-review.md — go through the checklist on localhost, log issues, then: npm run module -- close ${m.id}`);
    break;
  }
  case 'close': {
    const m = findModule(data, id);
    const open = storiesOf(data, m.id).filter((s) => s.status !== 'Done');
    if (open.length) fail(`Stories not Done: ${open.map((s) => `${s.id} (${s.status})`).join(', ')}`);
    const rv = join(ROOT, 'docs', 'reviews', `${m.id}-review.md`);
    if (!passed(rv)) fail(`Review not passed. Set "Result: Passed" in docs/reviews/${m.id}-review.md when no Blocker/Major issues are open.`);
    if (!passed(join(ROOT, m.handTest))) fail(`Hand test not passed. Run ${m.handTest} on localhost and set "Result: Passed".`);
    m.status = 'Done'; m.closedAt = today();
    save(data);
    if (inGit()) { git(`add -A`); git(`commit -m "${m.id}: module closed"`, { quiet: true }); git(`tag -a module/${m.id}-done -m "${m.id} ${m.name} done"`); }
    const next = data.modules.find((x) => x.status !== 'Done');
    ok(`${m.id} closed and tagged module/${m.id}-done.` + (next ? ` Next module: ${next.id} ${next.name} → npm run story -- next` : ''));
    break;
  }
  default:
    console.log('Usage: npm run module -- status <Mxx> | review <Mxx> | close <Mxx>');
}
