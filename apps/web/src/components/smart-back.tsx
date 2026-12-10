'use client';

import { Button } from '@whinora/whin-ui';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useI18n } from '@/i18n/i18n-provider';
import { APPS, appLabelKey } from '@/lib/apps';
import { backTarget, recordVisit } from '@/lib/back-nav';

const KEY = 'whin.backTrail';

function readTrail(): string[] {
  try {
    const value: unknown = JSON.parse(window.sessionStorage.getItem(KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.startsWith('/')) : [];
  } catch {
    return [];
  }
}

/** Back on every app page but Home: to the page the person came from, else to the page above. */
export function SmartBack() {
  const { t } = useI18n();
  const router = useRouter();
  const pathname = usePathname() ?? '/';
  const [trail, setTrail] = useState<string[]>([]);

  useEffect(() => {
    const next = recordVisit(readTrail(), pathname + window.location.search);
    try {
      window.sessionStorage.setItem(KEY, JSON.stringify(next));
    } catch {
      // Private mode without storage: Back still goes to the page above.
    }
    setTrail(next);
  }, [pathname]);

  if (pathname === '/') return null;
  const target = backTarget(trail, pathname);
  const app = target.fromTrail ? undefined : APPS.find((item) => item.href === target.href);
  const label = app ? t('shell.backTo', { page: t(appLabelKey(app)) }) : t('shell.back');
  return (
    <div className="smart-back">
      <Button
        variant="tertiary"
        size="sm"
        icon="back"
        onClick={() => {
          if (target.fromTrail && window.history.length > 1) router.back();
          else router.push(target.href);
        }}
      >
        {label}
      </Button>
    </div>
  );
}
