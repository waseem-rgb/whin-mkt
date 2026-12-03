// M08-01: a validation pattern typed by a marketer runs on every public answer, so it must not be
// able to hang the API (catastrophic backtracking). Only short patterns without back-references,
// look-arounds or a quantified group that itself repeats are accepted. Answers are at most 2,000
// characters anyway.

const NESTED_QUANTIFIER = /\((?:[^()\\]|\\.)*[+*}](?:[^()\\]|\\.)*\)\s*[+*{?]/;
const FORBIDDEN = /\\[1-9]|\\k<|\(\?[=!<]/;

export function isSafePattern(pattern: string): boolean {
  if (pattern.length < 1 || pattern.length > 200) return false;
  if (FORBIDDEN.test(pattern) || NESTED_QUANTIFIER.test(pattern)) return false;
  try {
    new RegExp(`^(?:${pattern})$`, 'u');
    return true;
  } catch {
    return false;
  }
}
