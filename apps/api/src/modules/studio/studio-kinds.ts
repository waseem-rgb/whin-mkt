// M23-01: the pure rules of a studio piece — the kinds the Content agent writes beyond templates
// (ad copy, blog posts, landing pages, video scripts; M23-02 adds product descriptions), each
// kind's fields and limits, and the problems a body has (path, code, expected) so the model can
// correct itself and the editor can show them. No database and no model here.

export const PIECE_KINDS = ['ad_copy', 'blog_post', 'landing_page', 'video_script', 'product_description'] as const;
export type PieceKind = (typeof PIECE_KINDS)[number];
/** The kinds a person writes from a brief (product descriptions come from the catalogue, M23-02). */
export const BRIEF_KINDS: readonly PieceKind[] = ['ad_copy', 'blog_post', 'landing_page', 'video_script'];

export const CALLS_TO_ACTION = ['shop_now', 'learn_more', 'sign_up', 'book_now', 'contact_us', 'get_offer', 'download', 'order_now'] as const;
export type CallToAction = (typeof CALLS_TO_ACTION)[number];

export const LIMITS = {
  ad_copy: { headline: 40, headlines: [3, 5], primaryText: 125, description: 90 },
  blog_post: { title: 90, metaDescription: 160, heading: 120, text: 4000, sections: [3, 8], words: 1500 },
  landing_page: { headline: 80, subheadline: 160, heading: 80, text: 1200, sections: [2, 5], ctaLabel: 30, seoTitle: 60, seoDescription: 160 },
  video_script: { title: 90, duration: [6, 90], scenes: [2, 12], visual: 300, voiceover: 400, onScreenText: 80 },
  product_description: { seoTitle: 60, short: 160, long: 1500, bullet: 120, bullets: [3, 5] },
} as const;

export type AdCopy = { headlines: string[]; primaryText: string; description: string; cta: CallToAction };
export type Section = { heading: string; text: string };
export type BlogPost = { title: string; metaDescription: string; sections: Section[] };
export type LandingPage = { headline: string; subheadline: string; sections: Section[]; ctaLabel: string; seoTitle: string; seoDescription: string };
export type Scene = { visual: string; voiceover: string; onScreenText: string; seconds: number };
export type VideoScript = { title: string; durationSeconds: number; scenes: Scene[] };
export const PRODUCT_PARTS = ['seoTitle', 'short', 'long', 'bullets'] as const;
export type ProductPart = (typeof PRODUCT_PARTS)[number];
export type ProductDescription = { seoTitle: string; short: string; long: string; bullets: string[]; parts: ProductPart[] };
export type PieceBody = AdCopy | BlogPost | LandingPage | VideoScript | ProductDescription;

/** A problem with a body: where, what, and what was expected (in English, for the model). */
export type BodyProblem = { path: string; code: 'field_required' | 'field_too_long' | 'field_invalid' | 'too_few' | 'too_many' | 'duration_mismatch' | 'too_many_words'; expected: string };

const obj = (value: unknown): Record<string, unknown> | null => (typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null);

/** Text as stored: line ends kept, control characters and angle brackets removed, trimmed. */
export function cleanText(value: unknown): string {
  if (typeof value !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').replace(/[<>]/g, '').trim();
}

export const wordCount = (text: string) => (text.trim() ? text.trim().split(/\s+/u).length : 0);

class Reader {
  readonly problems: BodyProblem[] = [];

  text(value: unknown, path: string, max: number, required = true): string {
    if (value !== undefined && value !== null && typeof value !== 'string') {
      this.problems.push({ path, code: 'field_invalid', expected: `text up to ${max} characters` });
      return '';
    }
    const text = cleanText(value);
    if (!text && required) this.problems.push({ path, code: 'field_required', expected: `text up to ${max} characters` });
    if ([...text].length > max) this.problems.push({ path, code: 'field_too_long', expected: `at most ${max} characters (has ${[...text].length})` });
    return text;
  }

  list<T>(value: unknown, path: string, [min, max]: readonly [number, number], read: (item: unknown, path: string) => T): T[] {
    if (!Array.isArray(value)) {
      this.problems.push({ path, code: 'field_required', expected: `a list of ${min} to ${max}` });
      return [];
    }
    if (value.length < min) this.problems.push({ path, code: 'too_few', expected: `at least ${min} (has ${value.length})` });
    if (value.length > max) this.problems.push({ path, code: 'too_many', expected: `at most ${max} (has ${value.length})` });
    return value.slice(0, max).map((item, index) => read(item, `${path}[${index}]`));
  }

  sections(value: unknown, path: string, range: readonly [number, number], heading: number, text: number): Section[] {
    return this.list(value, path, range, (item, at) => {
      const section = obj(item) ?? {};
      return { heading: this.text(section.heading, `${at}.heading`, heading), text: this.text(section.text, `${at}.text`, text) };
    });
  }
}

/** The body of a kind, cleaned, with every problem found. Unknown fields are left out. */
export function parseBody(kind: PieceKind, value: unknown): { body: PieceBody; problems: BodyProblem[] } {
  const raw = obj(value) ?? {};
  const read = new Reader();
  let body: PieceBody;
  if (kind === 'ad_copy') {
    const l = LIMITS.ad_copy;
    const cta = typeof raw.cta === 'string' && (CALLS_TO_ACTION as readonly string[]).includes(raw.cta) ? (raw.cta as CallToAction) : null;
    if (!cta) read.problems.push({ path: 'cta', code: raw.cta ? 'field_invalid' : 'field_required', expected: `one of ${CALLS_TO_ACTION.join(', ')}` });
    body = {
      headlines: read.list(raw.headlines, 'headlines', l.headlines, (item, at) => read.text(item, at, l.headline)),
      primaryText: read.text(raw.primaryText, 'primaryText', l.primaryText),
      description: read.text(raw.description, 'description', l.description),
      cta: cta ?? 'learn_more',
    };
  } else if (kind === 'blog_post') {
    const l = LIMITS.blog_post;
    const post: BlogPost = { title: read.text(raw.title, 'title', l.title), metaDescription: read.text(raw.metaDescription, 'metaDescription', l.metaDescription), sections: read.sections(raw.sections, 'sections', l.sections, l.heading, l.text) };
    const words = post.sections.reduce((sum, section) => sum + wordCount(section.heading) + wordCount(section.text), wordCount(post.title));
    if (words > l.words) read.problems.push({ path: 'sections', code: 'too_many_words', expected: `at most ${l.words} words (has ${words})` });
    body = post;
  } else if (kind === 'landing_page') {
    const l = LIMITS.landing_page;
    body = {
      headline: read.text(raw.headline, 'headline', l.headline),
      subheadline: read.text(raw.subheadline, 'subheadline', l.subheadline),
      sections: read.sections(raw.sections, 'sections', l.sections, l.heading, l.text),
      ctaLabel: read.text(raw.ctaLabel, 'ctaLabel', l.ctaLabel),
      seoTitle: read.text(raw.seoTitle, 'seoTitle', l.seoTitle),
      seoDescription: read.text(raw.seoDescription, 'seoDescription', l.seoDescription),
    };
  } else if (kind === 'video_script') {
    const l = LIMITS.video_script;
    const duration = Number(raw.durationSeconds);
    const durationOk = Number.isInteger(duration) && duration >= l.duration[0] && duration <= l.duration[1];
    if (!durationOk) read.problems.push({ path: 'durationSeconds', code: raw.durationSeconds === undefined ? 'field_required' : 'field_invalid', expected: `a whole number of seconds from ${l.duration[0]} to ${l.duration[1]}` });
    const scenes = read.list(raw.scenes, 'scenes', l.scenes, (item, at) => {
      const scene = obj(item) ?? {};
      const seconds = Number(scene.seconds);
      if (!Number.isInteger(seconds) || seconds < 1 || seconds > l.duration[1]) read.problems.push({ path: `${at}.seconds`, code: 'field_invalid', expected: 'a whole number of seconds, at least 1' });
      return {
        visual: read.text(scene.visual, `${at}.visual`, l.visual),
        voiceover: read.text(scene.voiceover, `${at}.voiceover`, l.voiceover, false),
        onScreenText: read.text(scene.onScreenText, `${at}.onScreenText`, l.onScreenText, false),
        seconds: Number.isInteger(seconds) && seconds >= 1 ? seconds : 1,
      };
    });
    const total = scenes.reduce((sum, scene) => sum + scene.seconds, 0);
    if (durationOk && scenes.length && total !== duration) read.problems.push({ path: 'scenes', code: 'duration_mismatch', expected: `scene seconds adding up to ${duration} (they add up to ${total})` });
    body = { title: read.text(raw.title, 'title', l.title), durationSeconds: durationOk ? duration : total, scenes };
  } else {
    const l = LIMITS.product_description;
    // M23-02: the parts the person asked for (all four by default); the others stay empty.
    const parts = Array.isArray(raw.parts) ? PRODUCT_PARTS.filter((part) => (raw.parts as unknown[]).includes(part)) : [...PRODUCT_PARTS];
    const wanted = parts.length ? parts : [...PRODUCT_PARTS];
    const has = (part: ProductPart) => wanted.includes(part);
    body = {
      seoTitle: has('seoTitle') ? read.text(raw.seoTitle, 'seoTitle', l.seoTitle) : '',
      short: has('short') ? read.text(raw.short, 'short', l.short) : '',
      long: has('long') ? read.text(raw.long, 'long', l.long) : '',
      bullets: has('bullets') ? read.list(raw.bullets, 'bullets', l.bullets, (item, at) => read.text(item, at, l.bullet)) : [],
      parts: wanted,
    };
  }
  return { body, problems: read.problems };
}

/** Every text of a body a reader sees, in order (for the brand checks and the language check). */
export function textsOf(kind: PieceKind, body: PieceBody): string[] {
  switch (kind) {
    case 'ad_copy': {
      const b = body as AdCopy;
      return [...b.headlines, b.primaryText, b.description];
    }
    case 'blog_post': {
      const b = body as BlogPost;
      return [b.title, b.metaDescription, ...b.sections.flatMap((section) => [section.heading, section.text])];
    }
    case 'landing_page': {
      const b = body as LandingPage;
      return [b.headline, b.subheadline, ...b.sections.flatMap((section) => [section.heading, section.text]), b.ctaLabel, b.seoTitle, b.seoDescription];
    }
    case 'video_script': {
      const b = body as VideoScript;
      return [b.title, ...b.scenes.flatMap((scene) => [scene.voiceover, scene.onScreenText])];
    }
    default: {
      const b = body as ProductDescription;
      return [b.seoTitle, b.short, b.long, ...b.bullets];
    }
  }
}

/** The format the writer is given per kind: field names, limits and a worked example. */
export function formatGuide(kind: PieceKind): string {
  const examples: Record<PieceKind, PieceBody> = {
    ad_copy: { headlines: ['New season at Lotus Home', 'Fresh colours for every room', 'Comfort you can feel'], primaryText: 'Our new season collection is here: soft linens and warm colours for every room.', description: 'Free delivery on orders this week.', cta: 'shop_now' },
    blog_post: { title: 'How to refresh a room for the new season', metaDescription: 'Five simple ideas to bring new colour and comfort into your home this season.', sections: [{ heading: 'Start with one colour', text: '…' }, { heading: 'Add soft textures', text: '…' }, { heading: 'Light it well', text: '…' }] },
    landing_page: { headline: 'A new season at Lotus Home', subheadline: 'Soft linens and warm colours, chosen for Indian homes.', sections: [{ heading: 'Made to last', text: '…' }, { heading: 'Easy returns', text: '…' }], ctaLabel: 'See the collection', seoTitle: 'New season collection | Lotus Home', seoDescription: 'Soft linens and warm colours for every room.' },
    video_script: { title: 'New season reel', durationSeconds: 15, scenes: [{ visual: 'A bright living room, morning light', voiceover: 'A new season is here.', onScreenText: 'New season', seconds: 5 }, { visual: 'Close-up of linen cushions', voiceover: 'Soft linens in warm colours.', onScreenText: 'Soft. Warm. Yours.', seconds: 5 }, { visual: 'Logo on the brand colour', voiceover: 'Lotus Home.', onScreenText: 'Shop now', seconds: 5 }] },
    product_description: { seoTitle: 'Linen cushion cover, sage | Lotus Home', short: 'A soft linen cushion cover in sage green.', long: '…', bullets: ['Pure linen', 'Hidden zip', 'Machine washable'], parts: ['seoTitle', 'short', 'long', 'bullets'] },
  };
  const rules: Record<PieceKind, string> = {
    ad_copy: `"headlines": ${LIMITS.ad_copy.headlines[0]}–${LIMITS.ad_copy.headlines[1]} headlines of at most ${LIMITS.ad_copy.headline} characters; "primaryText" at most ${LIMITS.ad_copy.primaryText}; "description" at most ${LIMITS.ad_copy.description}; "cta" one of ${CALLS_TO_ACTION.join(', ')}.`,
    blog_post: `"title" at most ${LIMITS.blog_post.title} characters; "metaDescription" at most ${LIMITS.blog_post.metaDescription}; "sections": ${LIMITS.blog_post.sections[0]}–${LIMITS.blog_post.sections[1]} of {"heading","text"}; at most ${LIMITS.blog_post.words} words in all.`,
    landing_page: `"headline" at most ${LIMITS.landing_page.headline}; "subheadline" at most ${LIMITS.landing_page.subheadline}; "sections": ${LIMITS.landing_page.sections[0]}–${LIMITS.landing_page.sections[1]} of {"heading","text"}; "ctaLabel" at most ${LIMITS.landing_page.ctaLabel}; "seoTitle" at most ${LIMITS.landing_page.seoTitle}; "seoDescription" at most ${LIMITS.landing_page.seoDescription}.`,
    video_script: `"title"; "durationSeconds" ${LIMITS.video_script.duration[0]}–${LIMITS.video_script.duration[1]}; "scenes": ${LIMITS.video_script.scenes[0]}–${LIMITS.video_script.scenes[1]} of {"visual","voiceover","onScreenText" (at most ${LIMITS.video_script.onScreenText}),"seconds"}, the seconds adding up to durationSeconds exactly.`,
    product_description: `"seoTitle" at most ${LIMITS.product_description.seoTitle}; "short" at most ${LIMITS.product_description.short}; "long" at most ${LIMITS.product_description.long}; "bullets": ${LIMITS.product_description.bullets[0]}–${LIMITS.product_description.bullets[1]} of at most ${LIMITS.product_description.bullet} characters.`,
  };
  return `Body format (${kind}): ${rules[kind]} Example: ${JSON.stringify(examples[kind])}`;
}
