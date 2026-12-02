// M05-01, M05-02: sample brand kits and assets (`pnpm db:seed`). Fixed ids: seeding again adds
// nothing. Every picture is drawn here (shapes only, no copyrighted images, no text that needs a
// font). Lotus Retail: a folder tree, Lotus Home logos, a Diwali banner used in the "Diwali offer"
// campaign, a pattern and a small PDF; brand kits for Lotus Home (2 versions) and Lotus Kids (its
// orange on white is below AA, kept with a reason). Desert Bloom: logo, Ramadan banner, brand kit.
import { createHash } from 'node:crypto';
import type pg from 'pg';
import sharp from 'sharp';
import { type AssetType, processImage, type ProcessedAsset } from '../src/modules/content/asset-rules.ts';
import { type BrandKit, contrastChecks } from '../src/modules/content/brand-kit-rules.ts';

const assetId = (c: 'a' | 'b', n: number) => `a55e0000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const folderId = (c: 'a' | 'b', n: number) => `f01d0000-0000-4000-8000-${c === 'a' ? '1' : '2'}${String(n).padStart(11, '0')}`;
const DIWALI_CAMPAIGN = 'ca400000-0000-4000-8000-100000000001';

type Person = { id: string; name: string };

const lotusSvg = (petal: string, text: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="480" height="160" viewBox="0 0 480 160">` +
  `<g transform="translate(80 80)">` +
  [0, 40, -40, 80, -80].map((angle) => `<ellipse rx="18" ry="52" fill="${petal}" opacity="0.9" transform="rotate(${angle}) translate(0 -20)"/>`).join('') +
  `</g><rect x="170" y="62" width="260" height="14" rx="7" fill="${text}"/><rect x="170" y="90" width="180" height="10" rx="5" fill="${text}" opacity="0.7"/></svg>`;

const bloomSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><rect width="400" height="400" rx="80" fill="#0f766e"/>` +
  [0, 60, 120, 180, 240, 300].map((angle) => `<ellipse cx="200" cy="120" rx="36" ry="80" fill="#fcd34d" transform="rotate(${angle} 200 200)"/>`).join('') +
  `<circle cx="200" cy="200" r="44" fill="#b45309"/></svg>`;

async function picture(width: number, height: number, background: string, shapes: string, format: 'jpeg' | 'png'): Promise<Buffer> {
  const overlay = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`);
  const image = sharp({ create: { width, height, channels: format === 'png' ? 4 : 3, background } }).composite([{ input: overlay }]);
  return format === 'png' ? image.png().toBuffer() : image.jpeg({ quality: 85 }).toBuffer();
}

const diyas = (count: number, width: number, y: number) =>
  Array.from({ length: count }, (_, index) => {
    const x = ((index + 0.5) * width) / count;
    return `<ellipse cx="${x}" cy="${y}" rx="48" ry="20" fill="#b45309"/><ellipse cx="${x}" cy="${y - 38}" rx="12" ry="26" fill="#fbbf24"/>`;
  }).join('');

/** A tiny one-page PDF with no text (a coloured square). */
function samplePdf(): Buffer {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Contents 4 0 R >>',
  ];
  const stream = '0.85 0.47 0.04 rg 40 40 220 120 re f';
  objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  let body = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

type SampleAsset = { n: number; name: string; fileName: string; type: AssetType; brand: string | null; folder: number | null; tags: string[]; alt?: Record<string, string>; data: () => Promise<Buffer> };

export async function seedContentSamples(client: pg.Client, country: 'IN' | 'AE', owner: Person): Promise<void> {
  const { rows: tables } = await client.query(`SELECT to_regclass('content.assets') AS found`);
  if (!tables[0].found) return;
  const c = country === 'IN' ? 'a' : 'b';
  if ((await client.query('SELECT 1 FROM content.assets WHERE id = $1', [assetId(c, 1)])).rowCount) return;
  const brand = async (name: string) => (await client.query(`SELECT id FROM tenant.brands WHERE name = $1 AND tenant_id = current_setting('app.tenant_id')::uuid`, [name])).rows[0]?.id ?? null;

  // Folders: [n, parent, name].
  const folders: [number, number | null, string][] =
    c === 'a'
      ? [
          [1, null, 'Brand'],
          [2, 1, 'Logos'],
          [3, null, 'Campaigns'],
          [4, 3, 'Diwali 2026'],
          [5, 3, 'Republic Day 2027'],
          [6, null, 'Documents'],
        ]
      : [
          [1, null, 'Brand'],
          [2, null, 'Campaigns'],
          [3, 2, 'Ramadan 2027'],
        ];
  for (const [n, parent, name] of folders) {
    await client.query(`INSERT INTO content.folders (id, parent_id, name, sample, created_by) VALUES ($1, $2, $3, true, $4) ON CONFLICT (id) DO NOTHING`, [folderId(c, n), parent ? folderId(c, parent) : null, name, owner.id]);
  }

  const assets: SampleAsset[] =
    c === 'a'
      ? [
          { n: 1, name: 'Lotus Home logo (light)', fileName: 'lotus-home-logo-light.svg', type: 'image/svg+xml', brand: 'Lotus Home', folder: 2, tags: ['logo'], alt: { en: 'Lotus Home logo', hi: 'लोटस होम का लोगो' }, data: async () => Buffer.from(lotusSvg('#be185d', '#1f2937')) },
          { n: 2, name: 'Lotus Home logo (dark)', fileName: 'lotus-home-logo-dark.png', type: 'image/png', brand: 'Lotus Home', folder: 2, tags: ['logo', 'dark'], data: () => sharp(Buffer.from(lotusSvg('#f9a8d4', '#f9fafb'))).png().toBuffer() },
          { n: 3, name: 'Lotus Home icon', fileName: 'lotus-home-icon.png', type: 'image/png', brand: 'Lotus Home', folder: 2, tags: ['logo', 'icon'], data: () => picture(512, 512, '#be185d', `<circle cx="256" cy="256" r="150" fill="#fdf2f8"/>`, 'png') },
          {
            n: 4, name: 'Diwali hero banner', fileName: 'diwali-hero-banner.jpg', type: 'image/jpeg', brand: 'Lotus Home', folder: 4, tags: ['diwali', 'banner', 'festive'],
            data: () => picture(1600, 900, '#4c0519', `<rect y="600" width="1600" height="300" fill="#7c2d12"/>${diyas(6, 1600, 640)}<circle cx="1350" cy="180" r="90" fill="#fde68a" opacity="0.8"/>`, 'jpeg'),
          },
          { n: 5, name: 'Diya pattern', fileName: 'diya-pattern.png', type: 'image/png', brand: 'Lotus Home', folder: 4, tags: ['diwali', 'pattern'], data: () => picture(800, 800, '#fff7ed', diyas(4, 800, 300) + diyas(4, 800, 600), 'png') },
          { n: 6, name: 'Lotus Kids logo', fileName: 'lotus-kids-logo.png', type: 'image/png', brand: 'Lotus Kids', folder: 2, tags: ['logo'], data: () => sharp(Buffer.from(lotusSvg('#f97316', '#1f2937'))).png().toBuffer() },
          { n: 7, name: 'Republic Day banner', fileName: 'republic-day-banner.jpg', type: 'image/jpeg', brand: null, folder: 5, tags: ['republic-day', 'banner'], data: () => picture(1600, 900, '#ffffff', `<rect width="1600" height="300" fill="#f97316"/><rect y="600" width="1600" height="300" fill="#15803d"/><circle cx="800" cy="450" r="110" fill="none" stroke="#1e3a8a" stroke-width="14"/>`, 'jpeg') },
          { n: 8, name: 'Lotus brand guide', fileName: 'lotus-brand-guide.pdf', type: 'application/pdf', brand: null, folder: 6, tags: ['guide'], data: async () => samplePdf() },
        ]
      : [
          { n: 1, name: 'Desert Bloom logo', fileName: 'desert-bloom-logo.svg', type: 'image/svg+xml', brand: 'Desert Bloom', folder: 1, tags: ['logo'], alt: { en: 'Desert Bloom logo', ar: 'شعار ديزرت بلوم' }, data: async () => Buffer.from(bloomSvg) },
          { n: 2, name: 'Desert Bloom icon', fileName: 'desert-bloom-icon.png', type: 'image/png', brand: 'Desert Bloom', folder: 1, tags: ['logo', 'icon'], data: () => sharp(Buffer.from(bloomSvg)).resize(256, 256).png().toBuffer() },
          {
            n: 3, name: 'Ramadan lanterns banner', fileName: 'ramadan-lanterns.jpg', type: 'image/jpeg', brand: 'Desert Bloom', folder: 3, tags: ['ramadan', 'banner'],
            data: () => picture(1600, 900, '#0c1a3a', [300, 700, 1100].map((x) => `<line x1="${x}" y1="0" x2="${x}" y2="260" stroke="#fcd34d" stroke-width="4"/><rect x="${x - 60}" y="260" width="120" height="180" rx="30" fill="#fbbf24"/><circle cx="${x}" cy="350" r="34" fill="#fff7ed"/>`).join('') + `<circle cx="1380" cy="160" r="80" fill="#fef3c7"/><circle cx="1410" cy="140" r="80" fill="#0c1a3a"/>`, 'jpeg'),
          },
        ];

  for (const asset of assets) {
    const data = await asset.data();
    const processed: ProcessedAsset = asset.type.startsWith('image/') ? await processImage(data, asset.type) : { original: { variant: 'original', contentType: asset.type, width: null, height: null, data }, renditions: [], width: null, height: null, colours: [] };
    await client.query(
      `INSERT INTO content.assets (id, brand_id, folder_id, name, file_name, kind, content_type, size_bytes, width, height, colours, tags, alt_text, sha256, sample, created_by, created_by_name, updated_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, true, $15, $16, $15)`,
      [
        assetId(c, asset.n), asset.brand ? await brand(asset.brand) : null, asset.folder ? folderId(c, asset.folder) : null, asset.name, asset.fileName,
        asset.type === 'application/pdf' ? 'document' : 'image', asset.type, processed.original.data.length, processed.width, processed.height, processed.colours, asset.tags,
        JSON.stringify(asset.alt ?? {}), createHash('sha256').update(data).digest('hex'), owner.id, owner.name,
      ],
    );
    for (const file of [processed.original, ...processed.renditions]) {
      await client.query(`INSERT INTO content.asset_files (asset_id, variant, content_type, width, height, size_bytes, data) VALUES ($1, $2, $3, $4, $5, $6, $7)`, [assetId(c, asset.n), file.variant, file.contentType, file.width, file.height, file.data.length, file.data]);
    }
  }

  // Brand kits: [brand, versions].
  const footer = (senderName: string, address: string, registration: string, unsubscribeLine: string, legal = '') => ({ senderName, address, registration, unsubscribeLine, legal });
  const lotusFooters = {
    en: footer('Lotus Home', 'Lotus Retail Pvt Ltd, 4th Floor, Palm Court, MG Road, Bengaluru 560001, India', 'CIN U52100KA2019PTC000000 (sample)', 'You get this email because you agreed to Lotus Home offers. Unsubscribe: {{unsubscribe_link}}'),
    hi: footer('लोटस होम', 'लोटस रिटेल प्रा. लि., चौथी मंज़िल, पाम कोर्ट, एमजी रोड, बेंगलुरु 560001, भारत', 'CIN U52100KA2019PTC000000 (नमूना)', 'आपको यह ईमेल इसलिए मिला क्योंकि आपने लोटस होम के ऑफ़र पाने की सहमति दी है। अनसब्सक्राइब करें: {{unsubscribe_link}}'),
  };
  type KitSample = { brand: string; versions: { kit: BrandKit; kept: { pair: string; reason: string }[]; note: string; at: string }[] };
  const kits: KitSample[] =
    c === 'a'
      ? [
          {
            brand: 'Lotus Home',
            versions: [
              {
                kit: { logos: { light: assetId(c, 1), dark: null, icon: null }, colours: { primary: '#9d174d', secondary: '#0f766e', accent: '#f59e0b', text: '#1f2937', background: '#ffffff', buttonText: '#ffffff' }, fonts: { heading: 'georgia', body: 'arial' }, footers: { en: lotusFooters.en } },
                kept: [],
                note: 'First kit',
                at: '2026-10-01T05:30:00Z',
              },
              {
                kit: { logos: { light: assetId(c, 1), dark: assetId(c, 2), icon: assetId(c, 3) }, colours: { primary: '#be185d', secondary: '#0f766e', accent: '#f59e0b', text: '#1f2937', background: '#fffbf5', buttonText: '#ffffff' }, fonts: { heading: 'poppins', body: 'noto-sans-devanagari' }, footers: lotusFooters },
                kept: [],
                note: 'Diwali refresh: warmer background, Hindi footer',
                at: '2026-10-20T05:30:00Z',
              },
            ],
          },
          {
            brand: 'Lotus Kids',
            versions: [
              {
                kit: {
                  logos: { light: assetId(c, 6), dark: null, icon: null },
                  colours: { primary: '#f97316', secondary: '#0ea5e9', accent: '#a3e635', text: '#1f2937', background: '#ffffff', buttonText: '#1f2937' },
                  fonts: { heading: 'poppins', body: 'mukta' },
                  footers: {
                    hi: footer('लोटस किड्स', 'लोटस रिटेल प्रा. लि., चौथी मंज़िल, पाम कोर्ट, एमजी रोड, बेंगलुरु 560001, भारत', '', 'ऑफ़र ईमेल बंद करने के लिए: {{unsubscribe_link}}'),
                    en: footer('Lotus Kids', 'Lotus Retail Pvt Ltd, 4th Floor, Palm Court, MG Road, Bengaluru 560001, India', '', 'To stop offer emails: {{unsubscribe_link}}'),
                  },
                },
                kept: [{ pair: 'primary_background', reason: 'Brand orange is fixed by the Lotus Kids brand book; it is used only for large shapes, never for text.' }],
                note: 'Orange kept below AA on purpose',
                at: '2026-10-05T05:30:00Z',
              },
            ],
          },
        ]
      : [
          {
            brand: 'Desert Bloom',
            versions: [
              {
                kit: {
                  logos: { light: assetId(c, 1), dark: null, icon: assetId(c, 2) },
                  colours: { primary: '#0f766e', secondary: '#b45309', accent: '#fcd34d', text: '#0c1a3a', background: '#fffdf7', buttonText: '#ffffff' },
                  fonts: { heading: 'cairo', body: 'noto-naskh-arabic' },
                  footers: {
                    ar: footer('ديزرت بلوم', 'ديزرت بلوم للتجارة ذ.م.م، شارع الشيخ زايد، دبي، الإمارات العربية المتحدة', 'رخصة تجارية 000000 (نموذج)', 'لإلغاء الاشتراك في رسائل العروض: {{unsubscribe_link}}'),
                    en: footer('Desert Bloom', 'Desert Bloom Trading LLC, Sheikh Zayed Road, Dubai, United Arab Emirates', 'Trade licence 000000 (sample)', 'To stop offer emails: {{unsubscribe_link}}'),
                  },
                },
                kept: [],
                note: 'First kit',
                at: '2026-10-03T06:00:00Z',
              },
            ],
          },
        ];
  for (const sample of kits) {
    const brandId = await brand(sample.brand);
    if (!brandId) continue;
    let version = 0;
    for (const item of sample.versions) {
      version += 1;
      const failing = contrastChecks(item.kit.colours).filter((check) => check.level === 'fail');
      const kept = failing.map((check) => ({ pair: check.pair, ratio: check.ratio, reason: item.kept.find((entry) => entry.pair === check.pair)?.reason ?? 'Sample' }));
      await client.query(
        `INSERT INTO content.brand_kit_versions (brand_id, version, kit, contrast_kept, note, sample, created_by, created_by_name, created_at) VALUES ($1, $2, $3, $4, $5, true, $6, $7, $8)`,
        [brandId, version, JSON.stringify(item.kit), JSON.stringify(kept), item.note, owner.id, owner.name, item.at],
      );
    }
    const last = sample.versions.at(-1)!.kit;
    for (const [slot, id] of Object.entries(last.logos)) {
      if (id) await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'brand_kit', $2, $3, $4)`, [id, brandId, `logo_${slot}`, owner.id]);
    }
  }
  // The Diwali banner is used in the Diwali offer campaign (its Assets tab).
  if (c === 'a' && (await client.query('SELECT 1 FROM campaigns.campaigns WHERE id = $1', [DIWALI_CAMPAIGN])).rowCount) {
    await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'campaign', $2, 'asset', $3)`, [assetId(c, 4), DIWALI_CAMPAIGN, owner.id]);
  }
}
