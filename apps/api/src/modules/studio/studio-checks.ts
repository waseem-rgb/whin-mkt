// M23-01: the checks every studio piece gets (on the AI's draft and on every save): the kind's
// fields and limits (studio-kinds.ts), the language's script, and the brand's text checks (banned
// words, absolute claims, prices — ai/content-checks.ts, the same rules as templates). Pure.
import { type BannedTerm, type CheckCode, type CheckOptions, inLanguage, runContentChecks } from '../ai/content-checks.js';
import { festivalChecks } from './studio-culture.js';
import { type BodyProblem, parseBody, type PieceBody, type PieceKind, textsOf } from './studio-kinds.js';
import { type ContentLanguage, scriptMatches } from './studio-languages.js';

/** The brand checks' codes plus the studio's own (M23-02 `fact_not_given`, M23-07 `festival_out_of_profile`). */
export type StudioViolation = { code: CheckCode | 'fact_not_given' | 'festival_out_of_profile'; severity: 'block' | 'warn'; term: string };

/**
 * The brand's banned words for a piece: in EN/AR/HI those of the language and "all"; in the other
 * languages (M23-07) every banned word whatever its language (brands list them in EN/AR/HI only).
 */
export function bannedFor(banned: BannedTerm[], language: ContentLanguage): BannedTerm[] {
  return language === 'en' || language === 'ar' || language === 'hi' ? banned.filter((item) => item.language === 'all' || item.language === language) : banned;
}
export type PieceChecks = { problems: BodyProblem[]; violations: StudioViolation[]; languageOk: boolean; blocking: number; warnings: number };

export function checkPiece(kind: PieceKind, value: unknown, language: ContentLanguage, options: CheckOptions, extra: StudioViolation[] = []): { body: PieceBody; checks: PieceChecks } {
  const { body, problems } = parseBody(kind, value);
  const text = textsOf(kind, body).filter(Boolean).join('\n');
  const violations: StudioViolation[] = [...runContentChecks(text, options), ...festivalChecks(text, language), ...extra];
  const languageOk = !text.trim() || scriptMatches(text, language);
  const blocking = problems.length + violations.filter((item) => item.severity === 'block').length + (languageOk ? 0 : 1);
  return { body, checks: { problems, violations, languageOk, blocking, warnings: violations.filter((item) => item.severity === 'warn').length } };
}

/** The problems in words for the model (one corrective retry). */
export function describeProblems(checks: PieceChecks, language: string): string {
  return [
    ...checks.problems.map((problem) => `${problem.path}: ${problem.code}, expected ${problem.expected}`),
    ...checks.violations.filter((item) => item.severity === 'block').map((item) => `${item.code}: remove "${item.term}"`),
    ...(checks.languageOk ? [] : [`language: write every text in ${language}`]),
  ]
    .join('; ')
    .slice(0, 600);
}

export { inLanguage };
