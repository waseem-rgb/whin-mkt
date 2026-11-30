// npm run tracker — rebuild tracker/TRACKER.md and print where the build stands.
import { load, writeTrackerMd, summary, storiesOf } from './lib.mjs';

const data = load();
writeTrackerMd(data);
const s = summary(data);
console.log(`WHIN-MKT · ${s.done}/${s.total} stories done (${s.pct}%)`);
for (const m of data.modules) {
  const st = storiesOf(data, m.id);
  const d = st.filter((x) => x.status === 'Done').length;
  console.log(`  ${m.id}  ${m.status.padEnd(11)} ${String(d).padStart(2)}/${String(st.length).padEnd(2)}  ${m.name}`);
}
const current = data.modules.find((m) => m.status !== 'Done');
if (current) {
  const next = storiesOf(data, current.id).find((x) => ['Fixing', 'In progress', 'To do'].includes(x.status));
  console.log(`\nCurrent module: ${current.id} ${current.name}` + (next ? `\nNext story:     ${next.id} ${next.title} (${next.status})` : '\nAll stories built — run: npm run module -- review ' + current.id));
}
console.log('\nTracker written to tracker/TRACKER.md');
