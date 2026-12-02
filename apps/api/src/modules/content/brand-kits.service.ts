// M05-01: brand kits. One kit per brand: logos (from the asset library), colours with a WCAG 2.1
// contrast check, fonts from an allowed list, the brand voice (linked to M02-06's brand voice, never
// copied) and the email footer and legal text per language. Every save is a new, unchangeable
// version; restoring an old version saves it again as the newest. The email builder (M06) and
// landing pages (M08/M09) read a kit through forRendering().
import { Inject, Injectable } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { type Language, LANGUAGES } from '../../errors/messages.js';
import { BrandVoiceService } from '../ai/brand-voice.service.js';
import type { Tone } from '../ai/brand-voice.js';
import { AuditService } from '../audit/audit.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import {
  type BrandKit,
  type ContrastPair,
  type ContrastResult,
  contrastChecks,
  DEFAULT_KIT,
  FONTS,
  type FontInfo,
  type Footer,
  type FooterRules,
  fontByKey,
  type KitChange,
  type KitWarning,
  kitDiff,
  LOGO_SLOTS,
  type LogoSlot,
  parseKept,
  parseKit,
} from './brand-kit-rules.js';

type VersionRow = {
  id: string;
  brand_id: string;
  version: number;
  kit: BrandKit;
  contrast_kept: { pair: ContrastPair; ratio: string; reason: string }[];
  note: string;
  restored_from: number | null;
  sample: boolean;
  created_by: string | null;
  created_by_name: string;
  created_at: Date;
};
type BrandRow = { id: string; name: string; default_language: Language; status: string };

/** A logo as a page or an email shows it: the asset, its picture and its alt text. */
export type RenderLogo = { assetId: string; name: string; url: string; width: number | null; height: number | null; alt: string };

/**
 * M05-01: what the email builder (M06) and landing pages (M08, M09) need from a brand's kit, in one
 * language. Footer: the language's own, or the brand's default language's (fallback: true).
 */
export type BrandKitRendering = {
  brandId: string;
  brandName: string;
  version: number;
  language: Language;
  direction: 'ltr' | 'rtl';
  logos: Record<LogoSlot, RenderLogo | null>;
  colours: BrandKit['colours'];
  fonts: { heading: FontInfo; body: FontInfo };
  footer: (Footer & { language: Language; fallback: boolean }) | null;
  voice: { configured: boolean; description: string; tone: Tone; href: string };
};

const SLOT_OF: Record<LogoSlot, string> = { light: 'logo_light', dark: 'logo_dark', icon: 'logo_icon' };

@Injectable()
export class BrandKitsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(BrandVoiceService) private readonly voices: BrandVoiceService,
  ) {}

  // ------------------------------------------------------------ reading

  private async brand(client: pg.PoolClient, company: CompanyContext, brandId: string, lock = false): Promise<BrandRow> {
    if (!isUuid(brandId) || !mayUseBrand(company, brandId)) throw ApiError.notFound();
    const { rows } = await client.query<BrandRow>(`SELECT id, name, default_language, status FROM tenant.brands WHERE id = $1${lock ? ' FOR UPDATE' : ''}`, [brandId]);
    if (!rows[0]) throw ApiError.notFound();
    return rows[0];
  }

  private async latest(client: pg.PoolClient, brandId: string): Promise<VersionRow | undefined> {
    return (await client.query<VersionRow>('SELECT * FROM content.brand_kit_versions WHERE brand_id = $1 ORDER BY version DESC LIMIT 1', [brandId])).rows[0];
  }

  private async footerRules(client: pg.PoolClient, brand: BrandRow): Promise<FooterRules & { country: string }> {
    const country = (await client.query<{ country: string }>('SELECT country FROM tenant.companies')).rows[0]?.country ?? 'IN';
    const pack = this.packs.get(country);
    const email = (pack.channels.email ?? {}) as { promotional?: { unsubscribeLink?: boolean } };
    const unsubscribeRule = pack.rules.some((rule) => rule.type === 'unsubscribe-link');
    const packLanguages = (pack.languages as unknown as { code?: string }[] | string[]).map((item) => (typeof item === 'string' ? item : item.code)).filter((code): code is Language => (LANGUAGES as readonly string[]).includes(code ?? ''));
    return { country, unsubscribeRequired: unsubscribeRule || Boolean(email.promotional?.unsubscribeLink), defaultLanguage: brand.default_language, packLanguages };
  }

  /** The assets a kit names → { id: { name, kind, status, brandId, thumb } } (only ones this person may see). */
  private async logoAssets(client: pg.PoolClient, company: CompanyContext, kit: BrandKit) {
    const ids = LOGO_SLOTS.map((slot) => kit.logos[slot]).filter((id): id is string => Boolean(id));
    if (!ids.length) return new Map<string, { id: string; name: string; kind: string; status: string; brand_id: string | null; width: number | null; height: number | null; alt_text: Record<string, string> }>();
    const { rows } = await client.query(`SELECT id, name, kind, status, brand_id, width, height, alt_text FROM content.assets WHERE id = ANY($1::uuid[])`, [ids]);
    return new Map(rows.filter((row) => company.brandIds === null || (row.brand_id && company.brandIds.includes(row.brand_id))).map((row) => [row.id, row]));
  }

  private async view(client: pg.PoolClient, company: CompanyContext, brand: BrandRow, row: VersionRow | undefined, warnings: KitWarning[] = []) {
    const kit = row?.kit ?? DEFAULT_KIT;
    const rules = await this.footerRules(client, brand);
    const assets = await this.logoAssets(client, company, kit);
    const logos = Object.fromEntries(
      LOGO_SLOTS.map((slot) => {
        const asset = kit.logos[slot] ? assets.get(kit.logos[slot]!) : undefined;
        return [slot, asset ? { id: asset.id, name: asset.name, status: asset.status, url: `/v1/assets/${asset.id}/file?variant=thumb&inline=1` } : null];
      }),
    );
    const kept = new Map((row?.contrast_kept ?? []).map((item) => [item.pair, item.reason]));
    const contrast = contrastChecks(kit.colours).map((item) => ({ ...item, keptReason: item.level === 'fail' ? (kept.get(item.pair) ?? null) : null }));
    const parsed = parseKit(kit, rules);
    return {
      brand: { id: brand.id, name: brand.name, defaultLanguage: brand.default_language, status: brand.status },
      country: rules.country,
      version: row?.version ?? 0,
      savedAt: row?.created_at.toISOString() ?? null,
      savedBy: row?.created_by_name ?? null,
      sample: row?.sample ?? false,
      kit,
      logos,
      contrast,
      warnings: row ? [...parsed.warnings, ...warnings] : [],
      footerRules: { unsubscribeRequired: rules.unsubscribeRequired, defaultLanguage: rules.defaultLanguage, packLanguages: rules.packLanguages },
      fonts: FONTS,
      canEdit: can(company, 'content:edit') && brand.status === 'active',
      voiceHref: '/settings/brand-voice',
    };
  }

  /** GET /v1/brand-kits: every brand this person may see, with its kit's version and contrast state. */
  list(company: CompanyContext) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<BrandRow & { version: number | null; kit: BrandKit | null; contrast_kept: VersionRow['contrast_kept'] | null; created_at: Date | null; created_by_name: string | null }>(
        `SELECT b.id, b.name, b.default_language, b.status, v.version, v.kit, v.contrast_kept, v.created_at, v.created_by_name
           FROM tenant.brands b
           LEFT JOIN LATERAL (SELECT * FROM content.brand_kit_versions k WHERE k.brand_id = b.id ORDER BY version DESC LIMIT 1) v ON TRUE
          ORDER BY b.status, lower(b.name)`,
      );
      return {
        canEdit: can(company, 'content:edit'),
        items: rows
          .filter((row) => mayUseBrand(company, row.id))
          .map((row) => {
            const checks = contrastChecks((row.kit ?? DEFAULT_KIT).colours);
            return {
              brandId: row.id,
              brandName: row.name,
              brandStatus: row.status,
              defaultLanguage: row.default_language,
              version: row.version ?? 0,
              savedAt: row.created_at?.toISOString() ?? null,
              savedBy: row.created_by_name,
              colours: (row.kit ?? DEFAULT_KIT).colours,
              contrastFailing: row.kit ? checks.filter((item) => item.level === 'fail').length : 0,
              contrastKept: (row.contrast_kept ?? []).length,
              footerLanguages: row.kit ? Object.keys(row.kit.footers) : [],
            };
          }),
      };
    });
  }

  /** GET /v1/brand-kits/:brandId: the brand's kit (version 0 = not saved yet, the defaults). */
  get(company: CompanyContext, brandId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      return this.view(client, company, brand, await this.latest(client, brand.id));
    });
  }

  /** GET /v1/brand-kits/:brandId/versions: newest first, each with what changed from the one before. */
  versions(company: CompanyContext, brandId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const { rows } = await client.query<VersionRow>('SELECT * FROM content.brand_kit_versions WHERE brand_id = $1 ORDER BY version', [brand.id]);
      const items = rows.map((row, index) => ({
        version: row.version,
        savedAt: row.created_at.toISOString(),
        savedBy: row.created_by_name,
        note: row.note,
        restoredFrom: row.restored_from,
        contrastKept: row.contrast_kept,
        changes: kitDiff(index ? rows[index - 1]!.kit : null, row.kit) as KitChange[],
      }));
      return { items: items.reverse() };
    });
  }

  version(company: CompanyContext, brandId: string, number: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const row = /^\d{1,6}$/.test(number) ? (await client.query<VersionRow>('SELECT * FROM content.brand_kit_versions WHERE brand_id = $1 AND version = $2', [brand.id, Number(number)])).rows[0] : undefined;
      if (!row) throw ApiError.notFound();
      return { ...(await this.view(client, company, brand, row)), current: (await this.latest(client, brand.id))!.version };
    });
  }

  // ------------------------------------------------------------ writing

  /**
   * PUT /v1/brand-kits/:brandId { kit, contrastKeep: [{ pair, reason }], note }: saves a new version.
   * A colour pair below WCAG AA is refused (422 brand_kit_contrast_failing, with the pairs) unless
   * the person keeps it with a reason; the reasons are saved with the version and audited.
   */
  async save(company: CompanyContext, brandId: string, body: unknown) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    const input = objectWithOnly(body, ['kit', 'contrastKeep', 'note']);
    const note = typeof input.note === 'string' ? input.note.trim() : '';
    if (input.note !== undefined && typeof input.note !== 'string') throw ApiError.invalidFields([{ field: 'note', code: 'field_invalid' }]);
    if (note.length > 300) throw ApiError.invalidFields([{ field: 'note', code: 'field_too_long' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId, true);
      if (brand.status !== 'active') throw new ApiError(409, 'brand_kit_brand_archived');
      const rules = await this.footerRules(client, brand);
      const { kit, problems } = parseKit(input.kit, rules);
      const kept = parseKept(input.contrastKeep);
      problems.push(...kept.problems);
      // A logo already in the kit (same slot) stays acceptable even when this person cannot pick it
      // (an Agency member and a company-wide logo); a newly chosen one must be theirs to choose.
      problems.push(...(await this.logoProblems(client, company, brand, kit, (await this.latest(client, brand.id))?.kit ?? null)));
      if (problems.length) throw ApiError.invalidFields(problems);
      return this.append(client, company, brand, kit, kept.kept, { note, restoredFrom: null });
    });
  }

  /** POST /v1/brand-kits/:brandId/versions/:n/restore: the old version saved again as the newest. */
  async restore(company: CompanyContext, brandId: string, number: string) {
    if (!can(company, 'content:edit')) throw ApiError.forbidden();
    return this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId, true);
      if (brand.status !== 'active') throw new ApiError(409, 'brand_kit_brand_archived');
      const old = /^\d{1,6}$/.test(number) ? (await client.query<VersionRow>('SELECT * FROM content.brand_kit_versions WHERE brand_id = $1 AND version = $2', [brand.id, Number(number)])).rows[0] : undefined;
      if (!old) throw ApiError.notFound();
      const kit: BrandKit = structuredClone(old.kit);
      // M05 system test: a logo is never dropped silently. The version's own logos count as already
      // chosen; one archived, deleted or moved to another brand since refuses the restore.
      const logoProblems = await this.logoProblems(client, company, brand, kit, old.kit);
      if (logoProblems.length) throw new ApiError(409, 'brand_kit_restore_logo_gone', [], {}, { slots: logoProblems.map((problem) => problem.field.replace('logos.', '')) });
      // The reasons given for that version's colours still stand (the colours are the same).
      const kept = new Map(old.contrast_kept.map((item) => [item.pair, item.reason]));
      return this.append(client, company, brand, kit, kept, { note: '', restoredFrom: old.version });
    });
  }

  /**
   * Each logo must be an active image of this brand or a company-wide one. A newly chosen logo must
   * also be one this person may see (Agency: their brands' assets only); one already in `current`
   * at the same slot is kept even when they cannot see it (a company-wide logo the company set).
   */
  private async logoProblems(client: pg.PoolClient, company: CompanyContext, brand: BrandRow, kit: BrandKit, current: BrandKit | null) {
    const ids = LOGO_SLOTS.map((slot) => kit.logos[slot]).filter((id): id is string => Boolean(id));
    const { rows } = ids.length
      ? await client.query<{ id: string; kind: string; status: string; brand_id: string | null }>(`SELECT id, kind, status, brand_id FROM content.assets WHERE id = ANY($1::uuid[])`, [ids])
      : { rows: [] };
    const assets = new Map(rows.map((row) => [row.id, row]));
    const problems: { field: string; code: 'brand_kit_logo_invalid' }[] = [];
    for (const slot of LOGO_SLOTS) {
      const id = kit.logos[slot];
      if (!id) continue;
      const asset = assets.get(id);
      const valid = asset && asset.kind === 'image' && asset.status === 'active' && (asset.brand_id === null || asset.brand_id === brand.id);
      const visible = asset && (company.brandIds === null || (asset.brand_id !== null && company.brandIds.includes(asset.brand_id)));
      if (!valid || !(visible || current?.logos[slot] === id)) problems.push({ field: `logos.${slot}`, code: 'brand_kit_logo_invalid' });
    }
    return problems;
  }

  private async append(client: pg.PoolClient, company: CompanyContext, brand: BrandRow, kit: BrandKit, keptIn: Map<ContrastPair, string>, meta: { note: string; restoredFrom: number | null }, extraWarnings: KitWarning[] = []) {
    const checks = contrastChecks(kit.colours);
    const failing = checks.filter((item) => item.level === 'fail');
    const missing = failing.filter((item) => !keptIn.has(item.pair));
    if (missing.length) {
      throw new ApiError(422, 'brand_kit_contrast_failing', [], {}, { pairs: missing.map((item) => ({ pair: item.pair, ratio: item.ratio, required: item.aa })) });
    }
    const kept = failing.map((item) => ({ pair: item.pair, ratio: item.ratio, reason: keptIn.get(item.pair)! }));
    const before = await this.latest(client, brand.id);
    const version = (before?.version ?? 0) + 1;
    const { rows } = await client.query<VersionRow>(
      `INSERT INTO content.brand_kit_versions (brand_id, version, kit, contrast_kept, note, restored_from, created_by, created_by_name)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [brand.id, version, JSON.stringify(kit), JSON.stringify(kept), meta.note, meta.restoredFrom, company.userId, company.userName],
    );
    // "Used in": the kit's logos (only the newest version counts).
    await client.query(`DELETE FROM content.asset_usages WHERE used_by_type = 'brand_kit' AND used_by_id = $1`, [brand.id]);
    for (const slot of LOGO_SLOTS) {
      if (kit.logos[slot]) {
        await client.query(`INSERT INTO content.asset_usages (asset_id, used_by_type, used_by_id, slot, created_by) VALUES ($1, 'brand_kit', $2, $3, $4) ON CONFLICT DO NOTHING`, [kit.logos[slot], brand.id, SLOT_OF[slot], company.userId]);
      }
    }
    const changes = kitDiff(before?.kit ?? null, kit);
    await this.audit.record(client, {
      action: meta.restoredFrom ? 'restore' : before ? 'update' : 'create',
      record: { type: 'brand_kit', id: brand.id, label: `${brand.name} · v${version}` },
      before: before ? Object.fromEntries(changes.map((change) => [change.path, change.before])) : null,
      after: {
        ...Object.fromEntries(changes.map((change) => [change.path, change.after])),
        version,
        ...(meta.restoredFrom && { restoredFrom: meta.restoredFrom }),
        ...(kept.length && { contrastKept: kept.map((item) => `${item.pair} ${item.ratio}:1 — ${item.reason}`).join('; ') }),
      },
    });
    return this.view(client, company, brand, rows[0]!, extraWarnings);
  }

  // ------------------------------------------------------------ for rendering (M06, M08, M09)

  /**
   * The brand's kit in one language, typed, for the email builder and landing pages (and the
   * preview card). A brand with no saved kit gets the defaults (version 0). Throws not found when
   * the person may not see the brand.
   */
  async forRendering(company: CompanyContext, brandId: string, languageIn: string): Promise<BrandKitRendering> {
    const language: Language = (LANGUAGES as readonly string[]).includes(languageIn) ? (languageIn as Language) : 'en';
    const base = await this.database.inTenant(company.tenantId, async (client) => {
      const brand = await this.brand(client, company, brandId);
      const row = await this.latest(client, brand.id);
      const kit = row?.kit ?? DEFAULT_KIT;
      const assets = await this.logoAssets(client, company, kit);
      return { brand, row, kit, assets };
    });
    const { brand, row, kit, assets } = base;
    const effective = await this.voices.effective(company, brand.id);
    const own = kit.footers[language];
    const fallbackLanguage = brand.default_language;
    const footer = own ? { ...own, language, fallback: false } : kit.footers[fallbackLanguage] ? { ...kit.footers[fallbackLanguage]!, language: fallbackLanguage, fallback: true } : null;
    const logo = (slot: LogoSlot): RenderLogo | null => {
      const asset = kit.logos[slot] ? assets.get(kit.logos[slot]!) : undefined;
      if (!asset || asset.status !== 'active') return null;
      const alt = asset.alt_text?.[language] || asset.alt_text?.en || asset.name;
      return { assetId: asset.id, name: asset.name, url: `/v1/assets/${asset.id}/file?variant=email&inline=1`, width: asset.width, height: asset.height, alt };
    };
    return {
      brandId: brand.id,
      brandName: brand.name,
      version: row?.version ?? 0,
      language,
      direction: language === 'ar' ? 'rtl' : 'ltr',
      logos: { light: logo('light'), dark: logo('dark'), icon: logo('icon') },
      colours: kit.colours,
      fonts: { heading: fontByKey(kit.fonts.heading) ?? FONTS[0]!, body: fontByKey(kit.fonts.body) ?? FONTS[0]! },
      footer,
      voice: { configured: Boolean(effective.voice.guide.description || effective.voice.guide.do.length || effective.voice.banned.length), description: effective.voice.guide.description.slice(0, 280), tone: effective.voice.tone[language], href: '/settings/brand-voice' },
    };
  }

  /** The contrast of any colours (the page checks as you type; the same maths as saving). */
  contrast(body: unknown): { checks: ContrastResult[] } {
    const input = objectWithOnly(body, ['colours']);
    const { kit, problems } = parseKit({ ...DEFAULT_KIT, colours: input.colours, footers: {} }, { unsubscribeRequired: false, defaultLanguage: 'en', packLanguages: [] });
    const colourProblems = problems.filter((problem) => problem.field.startsWith('colours.'));
    if (colourProblems.length) throw ApiError.invalidFields(colourProblems);
    return { checks: contrastChecks(kit.colours) };
  }
}
