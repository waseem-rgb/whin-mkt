'use client';

import { SegmentedControl } from '@whinora/whin-ui';
import { useRouter } from 'next/navigation';
import { useI18n } from '@/i18n/i18n-provider';
import { savePreferences } from '@/lib/api-client';
import { LANGUAGE_NAMES, LOCALES, type Locale, localeCookie } from '@/i18n/locale-basics';

/**
 * English / العربية / हिन्दी. Remembers the choice on this device and redraws the page in it
 * (Arabic flips the layout right to left). With `save` (signed in) the choice is also saved on the
 * person first (M00-04), so every device and the API use it.
 */
export function LanguageSwitch(props: { onChange?: (locale: Locale) => void; save?: boolean }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  return (
    <SegmentedControl
      label={t('language.label')}
      value={locale}
      options={LOCALES.map((value) => ({ value, label: LANGUAGE_NAMES[value] }))}
      onChange={async (value) => {
        document.cookie = localeCookie(value);
        props.onChange?.(value);
        if (props.save) await savePreferences({ language: value });
        router.refresh();
      }}
    />
  );
}
