// M07-05: India's DLT template match. An SMS goes out only when its text is the wording registered
// at DLT, where each {#var#} placeholder may hold any text of up to 30 characters (DLT's limit).
// Runs of spaces and line breaks count as one space on both sides; nothing else is forgiven
// (letters, case, punctuation must be the registered ones).

/** DLT's longest value for one {#var#}. */
export const DLT_VAR_MAX = 30;
const VAR = /\{#var#\}/gi;

const normalise = (text: string) => text.replace(/\s+/g, ' ').trim();
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The registered wording as a pattern (anchored). */
export function dltPattern(registered: string): RegExp {
  const parts = normalise(registered).split(VAR).map(escape);
  return new RegExp(`^${parts.join(`[\\s\\S]{1,${DLT_VAR_MAX}}`)}$`, 'u');
}

export function matchesDlt(text: string, registered: string): boolean {
  if (!registered.trim()) return false;
  return dltPattern(registered).test(normalise(text));
}

/** How many {#var#} placeholders the wording has. */
export function dltVariableCount(registered: string): number {
  return (registered.match(VAR) ?? []).length;
}
