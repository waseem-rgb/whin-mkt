'use client';

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { Locale } from './locale-basics';
import { type Translate, translator } from './translate';

type I18n = { locale: Locale; t: Translate };

const I18nContext = createContext<I18n | null>(null);

/** Gives client components the page's language and t(); the layout passes one language's texts. */
export function I18nProvider(props: { locale: Locale; messages: Record<string, string>; children: ReactNode }) {
  const value = useMemo(
    () => ({ locale: props.locale, t: translator(props.messages) }),
    [props.locale, props.messages],
  );
  return <I18nContext.Provider value={value}>{props.children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const i18n = useContext(I18nContext);
  if (!i18n) throw new Error('useI18n must be used inside <I18nProvider>');
  return i18n;
}
