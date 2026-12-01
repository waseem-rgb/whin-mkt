// Theme (handbook §4, §11): light, dark or system, as in WHIN-Finance.
//   <html data-theme-choice="light|dark|system">  what the person chose
//   <html data-theme="light|dark">                 what is drawn (the handbook tokens switch on it)
// The server draws the first page from the cookie; a tiny script in <head> settles "system" before
// anything is painted (no flash in the wrong theme) and follows the device when it changes.

export const THEMES = ['light', 'dark', 'system'] as const;
export type Theme = (typeof THEMES)[number];
export const DEFAULT_THEME: Theme = 'system';
export const THEME_COOKIE = 'whinmkt-theme';
const DARK_QUERY = '(prefers-color-scheme: dark)';

export function resolveTheme(value: string | null | undefined): Theme {
  return THEMES.includes(value as Theme) ? (value as Theme) : DEFAULT_THEME;
}

/** The theme the server can draw: "system" starts light until the head script has looked. */
export function drawnTheme(choice: Theme, deviceIsDark = false): 'light' | 'dark' {
  if (choice === 'system') return deviceIsDark ? 'dark' : 'light';
  return choice;
}

export function themeAttributes(theme: Theme) {
  return { 'data-theme': drawnTheme(theme), 'data-theme-choice': theme } as const;
}

export const THEME_SCRIPT = `(function(){try{var d=document.documentElement,m=window.matchMedia('${DARK_QUERY}');function s(){if(d.getAttribute('data-theme-choice')==='system')d.setAttribute('data-theme',m.matches?'dark':'light')}s();m.addEventListener('change',s)}catch(e){}})();`;

/** In the browser: draw the chosen theme now and remember it on this device for a year. */
export function applyTheme(theme: Theme, doc: Document = document): void {
  const root = doc.documentElement;
  const deviceIsDark = typeof window !== 'undefined' && window.matchMedia?.(DARK_QUERY).matches === true;
  root.setAttribute('data-theme-choice', theme);
  root.setAttribute('data-theme', drawnTheme(theme, deviceIsDark));
  doc.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
}
