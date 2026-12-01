// The component stylesheet keeps Appendix B as it is, and its additions follow the handbook rules:
// tokens only, the type scale only, the handbook's shadows only, logical properties only.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = import.meta.dirname;
// The components, then the application shell (chapter 6, UI-03).
const css = [
  readFileSync(join(DIR, 'components.css'), 'utf8'),
  readFileSync(join(DIR, 'shell.css'), 'utf8'),
].join('\n');
const tokens = readFileSync(join(DIR, 'tokens.css'), 'utf8');
const split = css.indexOf('/* Part 2:');
const appendixB = css.slice(0, split);
const additions = css.slice(split);

describe('components.css', () => {
  it('opens a record header menu from the start on phones, where the actions start their own row', () => {
    expect(additions).toMatch(
      /\.profile-actions \.actions-menu \{\s*inset-inline-start: 0;\s*inset-inline-end: auto;/,
    );
  });

  it('centres grid headings, so sortable and plain headings sit on one line (CW12)', () => {
    expect(additions).toMatch(/table\.grid thead th \{[^}]*vertical-align: middle;/);
  });

  it('starts with Appendix B, every rule of it', () => {
    for (const selector of [
      '.btn {',
      '.btn-primary {',
      '.btn-accent {',
      '.btn-outline {',
      '.btn-danger {',
      '.btn-link {',
      '.btn-sm {',
      '.btn-tertiary {',
      '.field {',
      '.field > label {',
      '.field .req {',
      '.card {',
      '.card-title {',
      '.chip {',
      '.chip .dot {',
      '.chip-success {',
      '.chip-neutral {',
      'table.grid {',
      'table.grid th button.sort {',
      'table.grid tbody tr.selected {',
      '.tabs {',
      '.tabs button {',
      '.modal {',
      '.scrim.sheet {',
      '.side-sheet {',
      '.logo {',
      '.logo .logo-tag {',
      '.app-icon {',
      '.app-icon-sm {',
      '.app-icon-lg {',
      '.hue-blue {',
      '.topbar {',
      '.home-banner {',
      '.home-banner::after {',
    ]) {
      expect(appendixB, selector).toContain(selector);
    }
    expect(appendixB).toContain('min-height: var(--target);\n  padding: 0 18px;');
    expect(appendixB).toContain(
      'outline: 2px solid color-mix(in srgb, var(--brand) 30%, transparent);',
    );
    expect(appendixB).toContain(":root[data-theme='dark'] .hue-slate {");
  });

  it('has no stray text between rules (it would swallow the next selector)', () => {
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
    // A selector never contains an English word: "Data grid table.grid {" means a heading leaked in.
    const stray = code
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => /\{$/.test(line) && /(^|\s)[A-Z][a-z]+\s/.test(line));
    expect(stray).toEqual([]);
    expect(code).not.toMatch(/^[A-Z][a-z]+( [a-z]+)*\s*$/m);
  });

  it('adds no raw colours', () => {
    expect(additions).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(additions).not.toMatch(/\brgba?\(/);
  });

  it('adds only font sizes from the type scale', () => {
    const sizes = [...additions.matchAll(/font-size:\s*([^;]+);/g)].map((match) => match[1]);
    for (const size of sizes)
      expect(size).toMatch(/^var\(--fs-(hero|hero-count|display|h1|h2|body|small|caption)\)$/);
  });

  it('adds only the handbook shadows', () => {
    const shadows = [...additions.matchAll(/box-shadow:\s*([^;]+);/g)].map((match) => match[1]);
    for (const shadow of shadows) expect(shadow).toMatch(/^(var\(--shadow(-1|-2)?\)|none)$/);
  });

  it('uses only tokens that exist', () => {
    const used = new Set([...css.matchAll(/var\((--[\w-]+)/g)].map((match) => match[1]!));
    used.delete('--brand-tenant');
    used.delete('--brand-tenant-dark');
    for (const name of used) expect(tokens, name).toContain(`${name}:`);
  });

  it('uses logical properties, never left or right', () => {
    expect(css).not.toMatch(
      /(^|[\s;{])(left|right|margin-left|margin-right|padding-left|padding-right|border-left|border-right)\s*:/m,
    );
    expect(css).not.toMatch(/text-align:\s*(left|right)/);
  });
});

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return entry.name.endsWith('.tsx') && !entry.name.endsWith('.test.tsx') ? [path] : [];
  });
}

describe('class names', () => {
  it('every class a component writes is styled', () => {
    // Quoted words on lines that build a class name (className=…, cx(…), triggerClass).
    const names = sources(join(DIR, '..')).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((line) => /className|cx\(|'btn'|`btn-/.test(line) && !/role=|aria-/.test(line))
        .flatMap((line) => [...line.matchAll(/'([a-z][a-z0-9 -]*)'/g)].map((match) => match[1]!))
        .flatMap((text) => text.split(' '))
        .filter((name) => name && !name.endsWith('-')),
    );
    const ignored = new Set([
      'md',
      'sm',
      'lg',
      'rail',
      'strip',
      'outline',
      'plain',
      'compact',
      'comfortable',
      'brand',
      'end',
      'start',
      'sheet',
      'modal',
      'error',
      'h2',
      'h3',
      'p',
      'a',
      'section',
      'button',
      'type',
      'id',
    ]);
    const missing = [...new Set(names)].filter(
      (name) =>
        !ignored.has(name) &&
        !new RegExp(`\\.${name}(?![\\w-])`).test(css) &&
        !tokens.includes(`.${name}`),
    );
    expect(missing).toEqual([]);
  });
});
