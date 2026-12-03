// M08-02 / M08-03: the page block document, its renderer and the pop-up rules (no database).
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { PAGE_TEMPLATES, PAGE_WORDS, type PageRenderContext, parsePageDocument, readPageLink, renderPage, slugFrom, templateDocument, videoEmbed } from './page-blocks.js';
import { capAllows, parsePopupDefinition, scheduled, urlMatches } from './popup-rules.js';

const FORM = '11111111-1111-4111-8111-111111111111';
const IMAGE = '22222222-2222-4222-8222-222222222222';

function ctx(over: Partial<PageRenderContext> = {}): PageRenderContext {
  return {
    language: 'en',
    direction: 'ltr',
    brandName: 'Lotus Home',
    colours: { primary: '#be185d', secondary: '#0f766e', accent: '#f59e0b', text: '#1f2937', background: '#fffbf5', buttonText: '#ffffff' },
    fonts: { heading: "Poppins, 'Noto Sans Devanagari', Arial, sans-serif", body: 'Arial, sans-serif' },
    logo: null,
    footer: { senderName: 'Lotus Home', address: 'MG Road, Bengaluru', registration: 'CIN X', legal: '' },
    notice: { text: 'Read our privacy notice', url: 'https://app.example/privacy/x/en' },
    images: { [IMAGE]: { url: '/api/v1/public/assets/pa_abcdefghijklmnopqrstuvwxyz', width: 1600, height: 900 } },
    forms: { [FORM]: { publicKey: 'fm_abcdefghijklmnop1234', name: 'Gift enquiry' } },
    via: 'lp_abcdefghijklmnopqrst',
    scripts: ['/t/frame.js', '/t/st_abcdefghijklmnopqr.js'],
    words: PAGE_WORDS.en,
    mode: 'page',
    title: 'Diwali',
    description: 'Gifts',
    ogImage: null,
    ...over,
  };
}

describe('links and videos', () => {
  it('allows https and #block links only', () => {
    expect(readPageLink('https://lotus.example/sale?x=1')).toBe('https://lotus.example/sale?x=1');
    expect(readPageLink('#form')).toBe('#form');
    for (const bad of ['javascript:alert(1)', 'http://lotus.example', 'data:text/html,hi', '//evil.example', '/relative', 'https://user:pw@lotus.example', '{{store_link}}', 'mailto:a@b.example']) expect(readPageLink(bad)).toBeNull();
  });

  it('turns YouTube and Vimeo addresses into their privacy players and refuses other hosts', () => {
    expect(videoEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(videoEmbed('https://youtu.be/dQw4w9WgXcQ')?.src).toBe('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(videoEmbed('https://vimeo.com/76979871')?.src).toBe('https://player.vimeo.com/video/76979871?dnt=1');
    expect(videoEmbed('https://evil.example/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(videoEmbed('http://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(videoEmbed('https://www.youtube.com/watch?v=<script>')).toBeNull();
  });

  it('makes page addresses from names', () => {
    expect(slugFrom('Diwali gift guide!')).toBe('diwali-gift-guide');
    expect(slugFrom('عروض رمضان')).toBe('page');
  });
});

describe('the document', () => {
  it('drops unknown blocks, keeps one footer last and names problems by field', () => {
    const { document, problems } = parsePageDocument({
      blocks: [
        { type: 'footer' },
        { id: 'x', type: 'script', code: 'alert(1)' },
        { type: 'button', label: 'Go', url: 'javascript:alert(1)' },
        { type: 'columns', columns: [{ blocks: [{ type: 'hero', heading: 'No' }] }] },
        { type: 'text', text: 'Hello [there](http://plain.example)' },
        { type: 'video', url: 'https://evil.example/v.mp4', title: 'V' },
        { type: 'hero', heading: 'Hi', text: 'See [this](javascript:alert(1))' },
      ],
    });
    expect(document.blocks.at(-1)?.type).toBe('footer');
    expect(document.blocks.filter((block) => block.type === 'footer')).toHaveLength(1);
    expect(problems).toEqual(
      expect.arrayContaining([
        { field: 'blocks.1', code: 'page_blocks_invalid' },
        { field: 'blocks.2.url', code: 'page_link_invalid' },
        { field: 'blocks.3.columns', code: 'page_columns_count' },
        { field: 'blocks.3.columns.0.blocks.0', code: 'page_block_not_allowed' },
        { field: 'blocks.4.text', code: 'page_link_invalid' },
        { field: 'blocks.5.url', code: 'page_video_host' },
        // CW-6: the hero's text is checked too.
        { field: 'blocks.6.text', code: 'page_link_invalid' },
      ]),
    );
  });

  it('every starter template is a valid page, with and without a form', () => {
    for (const template of PAGE_TEMPLATES) {
      for (const language of ['en', 'ar', 'hi'] as const) {
        for (const formId of [FORM, null]) {
          const document = templateDocument(template, language, { formId, now: new Date('2026-12-01T00:00:00Z') });
          expect(parsePageDocument(document).problems, `${template} ${language}`).toEqual([]);
        }
      }
    }
  });

  it('pop-ups take only text, image, button, form and countdown blocks', () => {
    const { problems } = parsePageDocument({ blocks: [{ type: 'hero', heading: 'x' }, { type: 'text', text: 'Hi' }] }, { popup: true });
    expect(problems).toEqual([{ field: 'blocks.0', code: 'page_block_not_allowed' }]);
  });
});

describe('rendering', () => {
  const page = parsePageDocument({
    seo: { title: 'Diwali', description: 'Gifts' },
    blocks: [
      { id: 'hero', type: 'hero', heading: 'Gifts <script>alert(1)</script>', text: '**Free** wrapping', buttonLabel: 'Ask', buttonUrl: '#form', assetId: IMAGE, alt: 'Diyas "lit"', layout: 'split' },
      { id: 'body', type: 'text', text: 'Read [the guide](https://lotus.example/guide) " onmouseover="alert(1)\n- one\n- two' },
      { id: 'form', type: 'form', formId: FORM, heading: 'Ask us' },
      { id: 'video', type: 'video', url: 'https://youtu.be/dQw4w9WgXcQ', title: 'Our story' },
      { id: 'count', type: 'countdown', heading: 'Ends in', endsAt: '2026-12-20T18:30:00Z', endedText: '' },
      { id: 'faq', type: 'faq', items: [{ question: 'When?', answer: 'Soon.' }] },
      { type: 'footer' },
    ],
  }).document;

  it('is standalone HTML: escaped text, no inline script, no event handlers, no style attributes', () => {
    const { html, csp } = renderPage(page, ctx());
    expect(html).toMatch(/^<!DOCTYPE html>/);
    expect(html).toContain('<html lang="en" dir="ltr">');
    expect(html).toContain('Gifts &lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toMatch(/<script>(?!<\/script>)/);
    expect(html.match(/<script[^>]*>/g)).toEqual(['<script src="/t/frame.js" defer>', '<script src="/t/st_abcdefghijklmnopqr.js" defer>']);
    expect(html).not.toMatch(/<[^>]*\son[a-z]+=/i);
    expect(html).not.toContain('style="');
    expect(html).toContain('<strong>Free</strong>');
    expect(html).toContain('<a href="https://lotus.example/guide" target="_blank" rel="noopener">the guide</a>');
    expect(html).toContain('<ul><li>one</li><li>two</li></ul>');
    expect(html).toContain('href="#form"');
    expect(html).toContain('src="/f/fm_abcdefghijklmnop1234?embed=1&amp;lang=en&amp;via=lp_abcdefghijklmnopqrst"');
    expect(html).toContain('https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ');
    expect(html).toContain('data-ends-at="2026-12-20T18:30:00.000Z"');
    expect(html).toContain('alt="Diyas &quot;lit&quot;"');
    expect(html).toContain('Read our privacy notice');
    // The one <style> is allowed by its hash; frames only for this site and the video players.
    const css = /<style>([\s\S]*?)<\/style>/.exec(html)![1]!;
    expect(csp).toContain(`style-src 'sha256-${createHash('sha256').update(css).digest('base64')}'`);
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain('https://www.youtube-nocookie.com');
    expect(csp).not.toContain('unsafe-inline');
  });

  it('Arabic pages are right to left; the layout uses logical properties so it mirrors', () => {
    const { html } = renderPage(page, ctx({ language: 'ar', direction: 'rtl', words: PAGE_WORDS.ar }));
    expect(html).toContain('<html lang="ar" dir="rtl">');
    expect(html).toContain('padding-inline-start');
    expect(html).not.toMatch(/(margin|padding)-(left|right)|text-align:(left|right)/);
  });

  it('previews show no scripts, a box for the form and no video player; pop-up frames may be framed by any site', () => {
    const preview = renderPage(page, ctx({ mode: 'preview' }));
    expect(preview.html).not.toContain('<script');
    expect(preview.html).toContain('wp-form-placeholder');
    expect(preview.html).not.toContain('youtube-nocookie');
    const popup = renderPage(page, ctx({ mode: 'popup', scripts: ['/t/frame.js'] }));
    expect(popup.csp).toContain('frame-ancestors *');
    expect(popup.html).toContain('class="wp-popup"');
    expect(popup.html).not.toContain('<header');
  });

  it('a form the page may not use shows a short note instead', () => {
    const { html } = renderPage(page, ctx({ forms: {} }));
    expect(html).not.toContain('/f/');
    expect(html).toContain('This form is not available.');
  });
});

describe('pop-up rules', () => {
  it('reads a definition with defaults and names problems', () => {
    const ok = parsePopupDefinition({ variants: { a: { blocks: [{ type: 'text', text: 'Hi' }] } } });
    expect(ok.problems).toEqual([]);
    expect(ok.definition).toMatchObject({ ab: { enabled: false, split: 50 }, trigger: { kind: 'time', seconds: 10 }, caps: { frequency: 'session', stopAfterConversion: true }, variants: { b: null } });
    const bad = parsePopupDefinition({
      variants: { a: { blocks: [{ type: 'text', text: 'Hi' }] }, b: { blocks: [] } },
      ab: { enabled: true, split: 5 },
      trigger: { kind: 'scroll', percent: 0 },
      caps: { frequency: 'days', everyDays: 0, maxPerVisitor: 0 },
      schedule: { startsAt: '2026-12-10T00:00:00Z', endsAt: '2026-12-01T00:00:00Z' },
      pages: [{ op: 'contains', value: '' }],
    });
    expect(bad.problems.map((problem) => `${problem.field}:${problem.code}`)).toEqual(
      expect.arrayContaining(['variants.b.blocks:page_empty', 'ab.split:popup_split_invalid', 'trigger.percent:popup_number_range', 'caps.everyDays:popup_number_range', 'caps.maxPerVisitor:popup_number_range', 'schedule.endsAt:popup_dates_order', 'pages.0.value:field_required']),
    );
  });

  it('page rules: contains, equals, starts with, and exclusions', () => {
    expect(urlMatches([], '/anything')).toBe(true);
    expect(urlMatches([{ op: 'contains', value: 'diwali', exclude: false }], '/p/lotus-home/Diwali-gift-guide')).toBe(true);
    expect(urlMatches([{ op: 'equals', value: '/sale/', exclude: false }], '/sale?utm_source=x')).toBe(true);
    expect(urlMatches([{ op: 'equals', value: '/sale', exclude: false }], '/sale/shoes')).toBe(false);
    expect(urlMatches([{ op: 'starts_with', value: '/blog', exclude: false }], '/blog/post')).toBe(true);
    expect(urlMatches([{ op: 'starts_with', value: '/', exclude: false }, { op: 'contains', value: 'checkout', exclude: true }], '/checkout')).toBe(false);
  });

  it('frequency caps: once per visit, per day, every N days, a most per visitor, none after an answer', () => {
    const now = Date.parse('2026-12-03T12:00:00Z');
    const caps = (over: object) => ({ frequency: 'always' as const, everyDays: 7, maxPerVisitor: null, stopAfterConversion: true, ...over });
    const seen = (over: object = {}) => ({ shown: [] as number[], converted: false, sessionShown: false, ...over });
    expect(capAllows(caps({ frequency: 'session' }), seen({ sessionShown: true }), now)).toBe(false);
    expect(capAllows(caps({ frequency: 'session' }), seen(), now)).toBe(true);
    expect(capAllows(caps({ frequency: 'day' }), seen({ shown: [now - 3_600_000] }), now)).toBe(false);
    expect(capAllows(caps({ frequency: 'day' }), seen({ shown: [now - 86_400_000] }), now)).toBe(true);
    expect(capAllows(caps({ frequency: 'days', everyDays: 3 }), seen({ shown: [now - 2 * 86_400_000] }), now)).toBe(false);
    expect(capAllows(caps({ maxPerVisitor: 2 }), seen({ shown: [1, 2] }), now)).toBe(false);
    expect(capAllows(caps({}), seen({ converted: true }), now)).toBe(false);
    expect(capAllows(caps({ stopAfterConversion: false }), seen({ converted: true }), now)).toBe(true);
  });

  it('dates', () => {
    const at = new Date('2026-12-03T00:00:00Z');
    expect(scheduled({ schedule: { startsAt: '2026-12-04T00:00:00Z', endsAt: null } }, at)).toBe(false);
    expect(scheduled({ schedule: { startsAt: null, endsAt: '2026-12-03T00:00:00Z' } }, at)).toBe(false);
    expect(scheduled({ schedule: { startsAt: '2026-12-01T00:00:00Z', endsAt: '2026-12-31T00:00:00Z' } }, at)).toBe(true);
  });
});
