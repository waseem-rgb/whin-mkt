// M00-06: every word a person sees goes through t(). This guard looks for words written straight
// into JSX (">Save<") or into common text props (title="Save") in screens and components.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = join(import.meta.dirname, '..');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'test' ? [] : sourceFiles(path);
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

/** JSX text with letters, and title/label/placeholder/aria-label/alt props with literal words. */
const JSX_TEXT = />\s*([^<>{}\n]*[A-Za-z؀-ۿऀ-ॿ]{2,}[^<>{}\n]*)\s*</g;
const TEXT_PROP = /\b(title|label|placeholder|aria-label|alt|subtitle)="([^"]*[A-Za-z]{2,}[^"]*)"/g;

describe('no hard-coded text in screens (M00-06)', () => {
  it('every visible word comes from the translation files', () => {
    const problems: string[] = [];
    for (const file of sourceFiles(SRC)) {
      const code = readFileSync(file, 'utf8')
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/^\s*\/\/.*$/gm, '');
      for (const match of code.matchAll(JSX_TEXT)) {
        const text = match[1]!.trim();
        // TypeScript generics and comparisons can look like ">x<"; real JSX text has no "=>" etc.
        if (/[=;()&|]|^\w+$|extends/.test(text) && !/\s/.test(text.replace(/[=;()&|]/g, ''))) continue;
        if (/=>|\bconst\b|\breturn\b/.test(text)) continue;
        problems.push(`${relative(SRC, file)}: >${text}<`);
      }
      for (const match of code.matchAll(TEXT_PROP)) problems.push(`${relative(SRC, file)}: ${match[1]}="${match[2]}"`);
    }
    expect(problems).toEqual([]);
  });
});
