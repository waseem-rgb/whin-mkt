import { ICONS } from '@whinora/whin-ui';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import {
  APP_GROUPS,
  appGroupKey,
  appHintKey,
  appLabelKey,
  APPS,
  appOfPath,
  DEFAULT_FAVOURITES,
  favouritesFrom,
  matches,
  tabBarApps,
} from './apps';
import { drawnTheme, resolveTheme, themeAttributes } from './appearance';

describe('app registry (M00-03)', () => {
  it('every app has a unique id, a known group, an icon and texts in all three languages', () => {
    expect(new Set(APPS.map((app) => app.id)).size).toBe(APPS.length);
    for (const app of APPS) {
      expect(APP_GROUPS).toContain(app.group);
      expect(ICONS[app.icon], `${app.id} icon`).toBeTruthy();
      for (const locale of ['en', 'ar', 'hi'] as const) {
        expect(MESSAGES[locale][appLabelKey(app)], `${locale} ${app.id}`).toBeTruthy();
        expect(MESSAGES[locale][appHintKey(app)], `${locale} ${app.id} hint`).toBeTruthy();
      }
    }
    for (const group of APP_GROUPS) {
      expect(MESSAGES.en[appGroupKey(group)]).toBeTruthy();
      expect(APPS.some((app) => app.group === group), `${group} has apps`).toBe(true);
    }
  });

  it('every group of the flow is in the Menu, in order', () => {
    expect(APP_GROUPS).toEqual(['my-work', 'plan', 'create', 'audience', 'channels', 'automate', 'insights', 'administration']);
  });

  it('Favourites keep the saved order, drop unknown apps and default to the prototype list', () => {
    expect(favouritesFrom(null).map((app) => app.id)).toEqual(DEFAULT_FAVOURITES);
    expect(favouritesFrom(['inbox', 'nope', 'home']).map((app) => app.id)).toEqual(['inbox', 'home']);
    expect(favouritesFrom([]).map((app) => app.id)).toEqual(DEFAULT_FAVOURITES);
    expect(favouritesFrom(['nope']).map((app) => app.id)).toEqual(DEFAULT_FAVOURITES);
    expect(favouritesFrom(['inbox', 'inbox']).map((app) => app.id)).toEqual(['inbox']);
  });

  it('the phone tab bar takes the first two openable Favourites (not Home or Inbox)', () => {
    const delivered = APPS.filter((app) => app.delivered);
    expect(tabBarApps(favouritesFrom(['home', 'inbox']))).toEqual([]);
    expect(tabBarApps(favouritesFrom(DEFAULT_FAVOURITES)).every((app) => app.delivered)).toBe(true);
    expect(delivered.map((app) => app.id)).toEqual(['home', 'inbox', 'agents', 'plan', 'budget', 'campaigns', 'content', 'forms', 'personalise', 'pages', 'audience', 'website', 'messaging', 'social', 'ads', 'journeys', 'leads', 'events', 'loyalty', 'surveys', 'analytics', 'insights', 'predictions', 'experiments', 'country-packs', 'settings']);
  });

  it('finds the app of a page by the longest matching address', () => {
    expect(appOfPath('/')?.id).toBe('home');
    expect(appOfPath('/inbox/123')?.id).toBe('inbox');
    expect(appOfPath('/settings/country-packs')?.id).toBe('country-packs');
    expect(appOfPath('/settings/users')?.id).toBe('settings');
    expect(appOfPath('/inboxes')).toBeUndefined();
  });

  it('search matches the name or the hint, ignoring case', () => {
    expect(matches({ label: 'Campaigns', hint: 'A/B tests' }, 'camp')).toBe(true);
    expect(matches({ label: 'Campaigns', hint: 'A/B tests' }, 'a/b')).toBe(true);
    expect(matches({ label: 'الحملات' }, 'الحم')).toBe(true);
    expect(matches({ label: 'Campaigns' }, 'zzz')).toBe(false);
  });
});

describe('theme (M00-03)', () => {
  it('light, dark and system; anything else is system', () => {
    expect(resolveTheme('dark')).toBe('dark');
    expect(resolveTheme('purple')).toBe('system');
    expect(resolveTheme(undefined)).toBe('system');
  });

  it('system draws light on the server until the device is known', () => {
    expect(drawnTheme('system')).toBe('light');
    expect(drawnTheme('system', true)).toBe('dark');
    expect(themeAttributes('dark')).toEqual({ 'data-theme': 'dark', 'data-theme-choice': 'dark' });
  });
});
