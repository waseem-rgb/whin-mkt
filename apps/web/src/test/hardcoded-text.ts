// Finds words written straight into screens instead of coming from t() (M00-06). Used by
// i18n/no-hardcoded-text.test.ts over every .tsx file, and tested itself with known snippets.

/** Latin, Arabic and Devanagari letters. */
const LETTERS = 'A-Za-z\\u0600-\\u06FF\\u0900-\\u097F';
const TEXT_PROPS = '(?:title|label|placeholder|aria-label|alt|subtitle|text|eyebrow|summary)';

/** Text after a tag, up to the next tag or expression: ">Save<", ">Total: {n}". */
const JSX_TEXT = new RegExp(`>([^<>{}\\n]*[${LETTERS}]{2,}[^<>{}\\n]*)[<{]`, 'g');
/** Text after an expression, up to the next tag: "{n} items<". */
const JSX_TEXT_AFTER = new RegExp(`\\}([^<>{}\\n]*[${LETTERS}]{2,}[^<>{}\\n]*)<`, 'g');
/** A text prop with literal words: title="Save", title='حفظ'. */
const TEXT_PROP = new RegExp(`\\b${TEXT_PROPS}=(["'])([^"'\\n]*[${LETTERS}]{2,}[^"'\\n]*)\\1`, 'g');
/** A text prop with a literal expression: title={'Save'}, label={`Save now`}. */
const TEXT_PROP_EXPR = new RegExp(`\\b${TEXT_PROPS}=\\{\\s*(["'\`])([^"'\`\\n]*[${LETTERS}]{2,}[^"'\`\\n]*)\\1\\s*\\}`, 'g');

/** Code that happens to sit between > and < or { (generics, comparisons, arrows), not text. */
function looksLikeCode(text: string): boolean {
  return /=|&&|\|\||[;()]|\bextends\b|\breturn\b|\bconst\b|\bimport\b|\bexport\b|\btypeof\b/.test(text);
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
}

/** Every hard-coded text in one file's code, as short descriptions. */
export function findHardcodedText(source: string): string[] {
  const code = stripComments(source);
  const found: string[] = [];
  for (const match of [...code.matchAll(JSX_TEXT), ...code.matchAll(JSX_TEXT_AFTER)]) {
    const text = match[1]!.trim();
    if (text && !looksLikeCode(text)) found.push(`text "${text}"`);
  }
  for (const match of code.matchAll(TEXT_PROP)) found.push(`prop ${match[0]}`);
  for (const match of code.matchAll(TEXT_PROP_EXPR)) found.push(`prop ${match[0]}`);
  return found;
}
