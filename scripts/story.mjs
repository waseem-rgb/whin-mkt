// npm run story -- <next|show|start|built|fix|done> [id] [note] [--force] [--skip-tests]
import { execSync } from 'node:child_process';
import { load, save, findStory, findModule, storiesOf, gateFor, slug, today, git, inGit, commitTracker, fail, ok, ROOT } from './lib.mjs';

const [cmd, id, ...rest] = process.argv.slice(2);
const flags = new Set(rest.filter((a) => a.startsWith('--')));
const note = rest.filter((a) => !a.startsWith('--')).join(' ');
const data = load();

function show(s) {
  console.log(`\n${s.id} · ${s.title}  [${s.status}]  ${s.priority} · ${s.size}`);
  console.log(s.story);
  console.log('Acceptance criteria:');
  s.acceptance.forEach((a, i) => console.log(`  ${i + 1}. ${a}`));
  if (s.notes) console.log('Notes: ' + s.notes);
}

switch (cmd) {
  case 'next': {
    const m = data.modules.find((x) => x.status !== 'Done');
    if (!m) { ok('Every module is done.'); break; }
    const s = storiesOf(data, m.id).find((x) => ['Fixing', 'In progress', 'To do'].includes(x.status));
    if (!s) { console.log(`All stories in ${m.id} are built. Next: npm run module -- review ${m.id}`); break; }
    show(s);
    console.log(`\nStart it with: npm run story -- start ${s.id}`);
    break;
  }
  case 'show': show(findStory(data, id)); break;

  case 'start': {
    const s = findStory(data, id);
    const m = findModule(data, s.module);
    const open = gateFor(data, s.module);
    if (open.length && !flags.has('--force')) fail(`Module gate: finish ${open.map((x) => x.id).join(', ')} before starting ${s.id}. (Use --force only for agreed parallel work.)`);
    if (s.status === 'Done') fail(`${s.id} is already Done.`);
    s.branch = `story/${s.id}-${slug(s.title)}`;
    if (inGit()) {
      if (git('status --porcelain', { quiet: true })) console.warn('  Working tree has changes; commit or stash them first if they belong elsewhere.');
      const exists = git(`rev-parse --verify --quiet ${s.branch}`, { quiet: true });
      git(exists ? `checkout ${s.branch}` : `checkout -b ${s.branch}`);
    }
    if (open.length) s.notes = (s.notes ? s.notes + ' | ' : '') + `Started before ${open.map((x) => x.id).join(', ')} closed (--force).`;
    s.status = 'In progress'; s.startedAt = s.startedAt || today();
    if (m.status === 'Not started') m.status = 'Building';
    save(data); commitTracker(`${s.id}: started`); show(s);
    ok(`${s.id} started on branch ${s.branch}. Add its hand-test section to ${m.handTest}.`);
    break;
  }
  case 'built': {
    const s = findStory(data, id);
    if (!['In progress', 'Fixing'].includes(s.status)) fail(`${s.id} is ${s.status}; only In progress or Fixing stories can be marked Built.`);
    if (!flags.has('--skip-tests')) {
      console.log('Running tests…');
      try { execSync('npm test --silent', { cwd: ROOT, stdio: 'inherit' }); } catch { fail('Tests failed. Fix them, then run this again.'); }
    }
    s.status = 'Built'; s.builtAt = today();
    save(data); commitTracker(`${s.id}: built`);
    ok(`${s.id} is Built. Merge ${s.branch || 'the branch'} into main, then: npm run story -- done ${s.id}`);
    break;
  }
  case 'fix': {
    const s = findStory(data, id);
    const m = findModule(data, s.module);
    s.status = 'Fixing'; s.notes = (s.notes ? s.notes + ' | ' : '') + `Fix ${today()}: ${note || 'see review'}`;
    m.status = 'Fixing';
    if (inGit()) { const b = `fix/${s.id}-${slug(note || 'review')}`; s.branch = b; git(`checkout -b ${b}`); }
    save(data); commitTracker(`${s.id}: fixing - ${note || 'review issue'}`);
    ok(`${s.id} set to Fixing (${m.id} is Fixing). When fixed: npm run story -- built ${s.id}, merge, then done.`);
    break;
  }
  case 'done': {
    const s = findStory(data, id);
    if (!['Built', 'In review'].includes(s.status) && !flags.has('--force')) fail(`${s.id} is ${s.status}; mark it Built first.`);
    if (inGit()) {
      const br = git('rev-parse --abbrev-ref HEAD', { quiet: true });
      if (br !== 'main' && !flags.has('--force')) fail(`You are on ${br}. Merge into main first:\n  git checkout main && git merge --no-ff ${br} -m "Merge story ${s.id}"\n  then run: npm run story -- done ${s.id}`);
      s.commit = git('rev-parse --short HEAD', { quiet: true }) || '';
    }
    s.status = 'Done'; s.doneAt = today();
    save(data); commitTracker(`${s.id}: done`);
    const left = storiesOf(data, s.module).filter((x) => x.status !== 'Done').length;
    ok(`${s.id} Done.` + (left ? ` ${left} stories left in ${s.module}.` : ` All stories in ${s.module} done — run: npm run module -- review ${s.module}`));
    break;
  }
  default:
    console.log('Usage: npm run story -- next | show <id> | start <id> [--force] | built <id> [--skip-tests] | fix <id> "issue" | done <id>');
}
