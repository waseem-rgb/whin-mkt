import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderUi } from '../test/render';
import { PageHeader, PageHeaderBelow, ProfileHeader } from './components/page';
import { NavStrip } from './components/shell';
import { Tabs } from './components/tabs';
import { markStripEdges, showSelectedTab } from './strip';

/** A strip 200 px wide holding 600 px of tabs, the selected one at 400–500 px. */
function fakeLayout(strip: HTMLElement, selected: HTMLElement, scrollLeft = 0) {
  Object.defineProperty(strip, 'scrollWidth', { configurable: true, value: 600 });
  Object.defineProperty(strip, 'clientWidth', { configurable: true, value: 200 });
  strip.scrollLeft = scrollLeft;
  strip.getBoundingClientRect = () => ({ left: 0, right: 200 }) as DOMRect;
  selected.getBoundingClientRect = () => ({ left: 400, right: 500 }) as DOMRect;
}

const ITEMS = ['One', 'Two', 'Three', 'Four', 'Five'].map((label) => ({
  id: label.toLowerCase(),
  label,
}));

describe('scrolling tab strips (handbook §8: scroll, never wrap or widen)', () => {
  it('scrolls the strip itself so the selected tab shows in full', () => {
    renderUi(<Tabs id="t" label="Sections" items={ITEMS} selected="four" onSelect={() => {}} />);
    const strip = screen.getByRole('tablist');
    fakeLayout(strip, screen.getByRole('tab', { name: 'Four' }));
    showSelectedTab(strip);
    expect(strip.scrollLeft).toBe(324);
  });

  it('marks the sides with more tabs past the edge, so they fade', () => {
    renderUi(<Tabs id="t" label="Sections" items={ITEMS} selected="one" onSelect={() => {}} />);
    const strip = screen.getByRole('tablist');
    fakeLayout(strip, screen.getByRole('tab', { name: 'One' }));
    markStripEdges(strip);
    expect(strip).toHaveAttribute('data-more-end');
    expect(strip).not.toHaveAttribute('data-more-start');
    strip.scrollLeft = 200;
    markStripEdges(strip);
    expect(strip).toHaveAttribute('data-more-start');
    expect(strip).toHaveAttribute('data-more-end');
  });

  it('counts right-to-left scrolling (negative positions) from the start side', () => {
    const strip = document.createElement('div');
    Object.defineProperty(strip, 'scrollWidth', { value: 600 });
    Object.defineProperty(strip, 'clientWidth', { value: 200 });
    Object.defineProperty(strip, 'scrollLeft', { value: -400 });
    markStripEdges(strip);
    expect(strip).toHaveAttribute('data-more-start');
    expect(strip).not.toHaveAttribute('data-more-end');
  });

  it('marks nothing when every tab fits', () => {
    render(<NavStrip label="Pages" items={[{ id: 'a', label: 'A', href: '/a', current: true }]} />);
    const strip = screen.getByRole('navigation', { name: 'Pages' });
    expect(strip).not.toHaveAttribute('data-more-start');
    expect(strip).not.toHaveAttribute('data-more-end');
  });
});

describe('PageHeaderBelow (handbook §5: breadcrumbs → H1 → actions → strip → content)', () => {
  it('draws the frame strip right after the page header, not above it', () => {
    renderUi(
      <PageHeaderBelow content={<nav aria-label="Sub-pages">strip</nav>}>
        <PageHeader
          title="Users"
          breadcrumbs={[{ label: 'Settings', href: '/s' }, { label: 'Users' }]}
        />
        <p>content</p>
      </PageHeaderBelow>,
    );
    const header = screen.getByRole('heading', { level: 1 }).closest('header')!;
    expect(header.nextElementSibling).toBe(screen.getByRole('navigation', { name: 'Sub-pages' }));
    expect(screen.getByText('content').previousElementSibling).toHaveTextContent('strip');
  });

  it('a record page draws it right after its profile header (the H1 card)', () => {
    renderUi(
      <PageHeaderBelow content={<nav aria-label="Sub-pages">strip</nav>}>
        <ProfileHeader avatar={<span />} name="Bharat Traders" />
      </PageHeaderBelow>,
    );
    expect(screen.getByRole('region', { name: 'Bharat Traders' }).nextElementSibling).toBe(
      screen.getByRole('navigation', { name: 'Sub-pages' }),
    );
  });

  it('adds nothing outside a frame', () => {
    const { container } = renderUi(<PageHeader title="Home" />);
    expect(container.children).toHaveLength(1);
  });
});
