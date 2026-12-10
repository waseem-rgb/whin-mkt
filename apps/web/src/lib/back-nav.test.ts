import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { backTarget, PAGE_ROUTES, parentOf, recordVisit } from './back-nav';

function pagesUnder(dir: string, prefix = ''): string[] {
  const found: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) {
      if (name.startsWith('[...')) continue; // the "not found" catch-all is not a page to go back to
      found.push(...pagesUnder(full, `${prefix}/${name}`));
    } else if (name === 'page.tsx') found.push(prefix || '/');
  }
  return found;
}

describe('smart Back', () => {
  it('knows every app page (add new pages to PAGE_ROUTES)', () => {
    expect([...PAGE_ROUTES].sort()).toEqual(pagesUnder(join(__dirname, '../app/(app)')).sort());
  });

  it('goes up to the nearest page above', () => {
    expect(parentOf('/campaigns/sends/abc/report')).toBe('/campaigns/sends/abc');
    expect(parentOf('/campaigns/sends/abc')).toBe('/campaigns/sends');
    expect(parentOf('/leads/prospects/abc')).toBe('/leads/prospects');
    expect(parentOf('/ads/connect/pick/abc')).toBe('/ads');
    expect(parentOf('/leads')).toBe('/');
    expect(parentOf('/settings/users')).toBe('/settings');
  });

  it('keeps the pages visited in this tab: new pages push, a step back pops', () => {
    let trail = recordVisit([], '/leads');
    trail = recordVisit(trail, '/leads/prospects');
    trail = recordVisit(trail, '/leads/prospects/abc');
    expect(trail).toEqual(['/leads', '/leads/prospects', '/leads/prospects/abc']);
    expect(backTarget(trail, '/leads/prospects/abc')).toEqual({ href: '/leads/prospects', fromTrail: true });
    trail = recordVisit(trail, '/leads/prospects');
    expect(trail).toEqual(['/leads', '/leads/prospects']);
    expect(recordVisit(trail, '/leads/prospects')).toEqual(trail);
  });

  it('opened straight from a link: goes to the page above', () => {
    expect(backTarget([], '/leads/quality')).toEqual({ href: '/leads', fromTrail: false });
    expect(backTarget(['/inbox'], '/leads/quality')).toEqual({ href: '/leads', fromTrail: false });
  });

  it('keeps a filter the person came from', () => {
    const trail = recordVisit(recordVisit([], '/leads?grade=D'), '/leads/abc');
    expect(backTarget(trail, '/leads/abc')).toEqual({ href: '/leads?grade=D', fromTrail: true });
  });
});
