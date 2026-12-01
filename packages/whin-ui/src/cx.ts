/** Joins class names, leaving out the empty ones: cx('btn', primary && 'btn-primary'). */
export function cx(...names: (string | false | null | undefined)[]): string {
  return names.filter(Boolean).join(' ');
}

/** Fills {placeholders} in a translated text: fillIn('Showing {shown} of {total}', { shown: 10, total: 64 }). */
export function fillIn(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(values, name) ? String(values[name]) : match,
  );
}
