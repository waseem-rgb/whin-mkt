import { getDeviceI18n } from '@/i18n/server';

// M14-03: the check-in app can be added to a phone's home screen; it opens on this event.
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const { locale, t } = await getDeviceI18n();
  const manifest = {
    name: t('events.checkin.appName'),
    short_name: t('events.checkin.appShort'),
    lang: locale,
    dir: locale === 'ar' ? 'rtl' : 'ltr',
    start_url: `/checkin/${encodeURIComponent(id)}`,
    scope: '/checkin/',
    display: 'standalone',
    background_color: '#ffffff',
    theme_color: '#0b5fcc',
  };
  return Response.json(manifest, { headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'no-cache' } });
}
