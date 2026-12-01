// M00-06: every word a person sees goes through t(). The guard scans every screen and component.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findHardcodedText } from '@/test/hardcoded-text';

const SRC = join(import.meta.dirname, '..');

function screenFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : screenFiles(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

describe('the guard itself', () => {
  it.each([
    ['<Button>Save</Button>', 'single word'],
    ['<th>Status</th>', 'single word in a cell'],
    ['<p>Total: {n}</p>', 'text before an expression'],
    ['<p>{n} items</p>', 'text after an expression'],
    ['<span>Two words here</span>', 'a sentence'],
    ['<h1>حالة النظام</h1>', 'Arabic'],
    ['<p>सिस्टम</p>', 'Hindi'],
    ['<Card title="System status" />', 'a text prop'],
    ['<Card title="حالة" />', 'an Arabic text prop'],
    ["<Card title={'System status'} />", 'a literal expression prop'],
    ['<Card label={`Save now`} />', 'a template literal prop'],
  ])('catches %s (%s)', (snippet) => {
    expect(findHardcodedText(snippet)).not.toEqual([]);
  });

  it.each([
    ["<Button>{t('ui.save')}</Button>", 'translated text'],
    ["<Card title={t('system.title')} />", 'translated prop'],
    ['const ok = a > b && c < d;', 'comparisons'],
    ['function f<T extends string>(x: Array<T>) {}', 'generics'],
    ['<li key={row.key} data-part={row.key}>', 'non-text props'],
    ['// <p>Hello there</p>', 'a comment'],
    ['<span className="num">{value}</span>', 'only an expression'],
  ])('leaves %s alone (%s)', (snippet) => {
    expect(findHardcodedText(snippet)).toEqual([]);
  });
});

describe('no hard-coded text in screens (M00-06)', () => {
  it('every visible word comes from the translation files', () => {
    const problems = screenFiles(SRC).flatMap((file) =>
      findHardcodedText(readFileSync(file, 'utf8')).map((problem) => `${relative(SRC, file)}: ${problem}`),
    );
    expect(problems).toEqual([]);
  });
});
