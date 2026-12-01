'use client';

import { SegmentedControl } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/i18n/i18n-provider';
import { LANGUAGE_NAMES, LOCALES, type Locale, localeCookie } from '@/i18n/locale-basics';

/**
 * English / العربية / हिन्दी. Remembers the choice on this device and redraws the page in it
 * (Arabic flips the layout right to left). M00-03 moves it into the avatar menu; M00-04 also
 * saves it on the signed-in person.
 */
export function LanguageSwitch(props: { onChange?: (locale: Locale) => void }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  return (
    <SegmentedControl
      label={t('language.label')}
      value={locale}
      options={LOCALES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
      onChange={(value) => {
        document.cookie = localeCookie(value);
        props.onChange?.(value);
        router.refresh();
      }}
    />
  );
}
