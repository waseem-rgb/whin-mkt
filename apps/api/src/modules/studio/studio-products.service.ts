// M23-02: product descriptions for many products at once. The products are the brand's product
// list (Brand voice catalogue, with price) and, when a store connector (Shopify, WooCommerce,
// Magento — M22) is connected, the products seen on its orders (name, store, order count; never a
// price). One batch writes one product_description piece per product through the studio writer
// (studio.check, one corrective retry), with the product's facts as the only data: any number in
// the copy that is not in the facts blocks it (product-facts.ts). Writing a product again adds a
// version to its piece. A batch counts as ONE Content agent action and one per-person use per product.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AgentsService } from '../ai/agents.service.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { AuditService } from '../audit/audit.service.js';
import { can, type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { csvCell } from '../../security/csv-cell.js';
import { PROVIDERS } from '../integrations/hub/catalogue.js';
import { factChecks, factsText, MAX_BATCH, PRODUCT_PARTS, type Product, type ProductPart, productKey } from './product-facts.js';
import { textsOf } from './studio-kinds.js';
import { CONTENT_LANGUAGE_NAMES, type ContentLanguage, isContentLanguage } from './studio-languages.js';
import { type BatchAction, StudioWriterService, type WriteResult } from './studio-writer.service.js';

const STORES = PROVIDERS.filter((provider) => provider.category === 'store');
const PART_WORDS: Record<ProductPart, string> = {
  seoTitle: 'an SEO title (up to 60 characters)',
  short: 'a short description (up to 160 characters)',
  long: 'a long description (up to 1,500 characters)',
  bullets: '3 to 5 bullet points (up to 120 characters each)',
};

export type ProductsView = { brandId: string; catalogue: Product[]; store: Product[]; stores: { id: string; name: string }[]; storeConnected: boolean };
export type BatchItem = { key: string; name: string; source: Product['source']; store: string | null } & WriteResult;

@Injectable()
export class StudioProductsService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AgentsService) private readonly agents: AgentsService,
    @Inject(StudioWriterService) private readonly writer: StudioWriterService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** GET /v1/studio/products?brandId= */
  async products(company: CompanyContext, brandIdIn: unknown): Promise<ProductsView> {
    if (typeof brandIdIn !== 'string' || !isUuid(brandIdIn)) throw ApiError.invalidFields([{ field: 'brandId', code: brandIdIn === undefined ? 'field_required' : 'field_invalid' }]);
    const brand = await this.writer.brandFor(company, brandIdIn);
    return this.database.inTenant(company.tenantId, async (client) => {
      // The brand's own products first, then the company's (the same list the writer sees).
      const catalogueRows = (
        await client.query<{ name: string; description: string; category: string; price: string | null; currency: string | null }>(
          `SELECT name, description, category, price::text AS price, currency FROM ai.catalogue_items
            WHERE brand_id = $1 OR brand_id IS NULL ORDER BY (brand_id IS NULL), position LIMIT 500`,
          [brand.id],
        )
      ).rows;
      const seen = new Set<string>();
      const catalogue: Product[] = [];
      for (const row of catalogueRows) {
        const key = productKey('catalogue', row.name);
        if (seen.has(key)) continue;
        seen.add(key);
        catalogue.push({ key, source: 'catalogue', name: row.name, description: row.description, category: row.category, price: row.price, currency: row.currency, store: null, orders: null });
      }
      const connected = (await client.query<{ provider: string }>(`SELECT provider FROM integrations.hub_connections WHERE status = 'connected' AND provider = ANY($1::text[])`, [STORES.map((store) => store.id)])).rows.map((row) => row.provider);
      const stores = STORES.filter((store) => connected.includes(store.id)).map((store) => ({ id: store.id, name: store.name }));
      const store: Product[] = [];
      if (stores.length) {
        const { rows } = await client.query<{ source: string; item: string; orders: number }>(
          `SELECT source, btrim(summary->>'item') AS item, count(*)::int AS orders FROM contacts.events
            WHERE type = 'purchase' AND source = ANY($1::text[]) AND coalesce(btrim(summary->>'item'), '') <> ''
            GROUP BY 1, 2 ORDER BY 3 DESC, 2 LIMIT 300`,
          [stores.map((item) => item.id)],
        );
        for (const row of rows) {
          const storeName = stores.find((item) => item.id === row.source)!.name;
          store.push({ key: productKey('store', row.item, row.source), source: 'store', name: row.item.slice(0, 200), description: '', category: '', price: null, currency: null, store: storeName, orders: row.orders });
        }
      }
      return { brandId: brand.id, catalogue, store, stores, storeConnected: stores.length > 0 };
    });
  }

  /** POST /v1/studio/products/write { brandId, language, parts, products: [key…] } */
  async write(company: CompanyContext, uiLanguage: Language, bodyIn: unknown): Promise<{ items: BatchItem[]; written: number; notWritten: number }> {
    if (!can(company, 'content:edit') || !can(company, 'agents:use')) throw ApiError.forbidden();
    const input = objectWithOnly(bodyIn, ['brandId', 'language', 'parts', 'products']);
    const problems: FieldProblem[] = [];
    if (typeof input.brandId !== 'string' || !isUuid(input.brandId)) problems.push({ field: 'brandId', code: input.brandId === undefined ? 'field_required' : 'field_invalid' });
    if (!isContentLanguage(input.language)) problems.push({ field: 'language', code: input.language === undefined ? 'field_required' : 'invalid_choice' });
    const parts = Array.isArray(input.parts) ? PRODUCT_PARTS.filter((part) => (input.parts as unknown[]).includes(part)) : [];
    if (!Array.isArray(input.parts) || !parts.length || input.parts.length !== parts.length) problems.push({ field: 'parts', code: Array.isArray(input.parts) && !input.parts.length ? 'field_required' : 'invalid_choice' });
    const keys = Array.isArray(input.products) ? [...new Set(input.products.filter((item): item is string => typeof item === 'string'))] : [];
    if (!Array.isArray(input.products) || !keys.length) problems.push({ field: 'products', code: 'field_required' });
    else if (keys.length > MAX_BATCH) problems.push({ field: 'products', code: 'field_too_long' });
    if (problems.length) throw ApiError.invalidFields(problems);
    const view = await this.products(company, input.brandId);
    const all = [...view.catalogue, ...view.store];
    const chosen = keys.map((key) => all.find((product) => product.key === key));
    if (chosen.some((product) => !product)) throw ApiError.invalidFields([{ field: 'products', code: 'field_invalid' }]);
    const brand = await this.writer.brandFor(company, view.brandId);
    const language = input.language as ContentLanguage;

    await this.agents.ensureDailyRoom(company, 'content', 1);
    await this.agents.ensureFeature(company, 'content', 'studio.write', chosen.length);
    const batch: BatchAction = { runId: null, seq: null, started: performance.now(), pieceIds: [] };
    const items: BatchItem[] = [];
    try {
      for (const product of chosen as Product[]) {
        const request = [
          `Write a product description for the brand ${brand.name}, in ${CONTENT_LANGUAGE_NAMES[language]}.`,
          `Product: ${product.name}`,
          `Parts wanted: ${parts.map((part) => PART_WORDS[part]).join('; ')}.`,
        ].join('\n');
        const result = await this.writer.writeOne(company, uiLanguage, {
          brandId: brand.id,
          brandName: brand.name,
          kind: 'product_description',
          language,
          request,
          instructions: [
            'Facts rule: describe only what the product_facts data says. Never state a price, discount, percentage, size, count or claim that is not in the facts; with no price given, write no price.',
            `Write only these parts: ${parts.join(', ')}; leave the other parts empty ("" or []). Put "parts": ${JSON.stringify(parts)} in the body.`,
          ].join('\n'),
          context: [{ label: 'product_facts', text: factsText(product) }],
          storedBrief: { goal: `Product description: ${product.name}`.slice(0, 300) },
          name: product.name.slice(0, 120),
          source: { product: { key: product.key, source: product.source, name: product.name, store: product.store }, facts: { name: product.name, description: product.description, category: product.category, price: product.price, currency: product.currency, store: product.store } },
          shapeBody: (raw) => ({ ...(raw && typeof raw === 'object' ? raw : {}), parts }),
          extraChecks: (body) => factChecks(textsOf('product_description', body), product),
          upsertKey: product.key,
          batch,
          memoryQuery: `${product.name}\n${product.category}\n${product.description}`,
        });
        items.push({ key: product.key, name: product.name, source: product.source, store: product.store, ...result });
      }
    } finally {
      if (batch.runId && batch.seq !== null) {
        await this.agents.settleAction(company, batch.runId, batch.seq, { executed: batch.pieceIds.length > 0, code: batch.pieceIds.length ? null : 'nothing_written', output: { pieceIds: batch.pieceIds, written: batch.pieceIds.length, products: chosen.length }, started: batch.started });
      }
    }
    const written = items.filter((item) => item.status === 'created').length;
    return { items, written, notWritten: items.length - written };
  }

  /** GET /v1/studio/products/export.csv?ids=a,b: the chosen descriptions, safe for spreadsheets. */
  async exportCsv(company: CompanyContext, idsIn: unknown): Promise<{ csv: string; filename: string }> {
    const ids = typeof idsIn === 'string' ? [...new Set(idsIn.split(',').map((item) => item.trim()).filter(Boolean))] : [];
    if (!ids.length || ids.length > 500 || ids.some((id) => !isUuid(id))) throw ApiError.invalidFields([{ field: 'ids', code: ids.length > 500 ? 'field_too_long' : 'field_invalid' }]);
    return this.database.inTenant(company.tenantId, async (client) => {
      const { rows } = await client.query<{ id: string; brand_id: string; language: string; name: string; body: Record<string, unknown>; source: Record<string, unknown> | null }>(
        `SELECT id, brand_id, language, name, body, source FROM studio.pieces WHERE id = ANY($1::uuid[]) AND kind = 'product_description' ORDER BY name, language`,
        [ids],
      );
      const usable = rows.filter((row) => mayUseBrand(company, row.brand_id));
      if (!usable.length) throw ApiError.notFound();
      const lines = [['product', 'source', 'language', 'seo_title', 'short', 'long', 'bullets'].join(',')];
      for (const row of usable) {
        const product = (row.source?.product ?? {}) as { name?: string; source?: string; store?: string | null };
        const body = row.body as { seoTitle?: string; short?: string; long?: string; bullets?: string[] };
        const source = product.source === 'store' ? (product.store ?? 'store') : 'catalogue';
        lines.push([product.name ?? row.name, source, row.language, body.seoTitle ?? '', body.short ?? '', body.long ?? '', (body.bullets ?? []).join(' | ')].map((cell) => csvCell(cell, true)).join(','));
      }
      await this.audit.record(client, { action: 'export', record: { type: 'studio_piece', id: null, label: 'Product descriptions CSV' }, after: { rows: usable.length } });
      return { csv: `\ufeff${lines.join('\r\n')}\r\n`, filename: `product-descriptions-${new Date().toISOString().slice(0, 10)}.csv` };
    });
  }
}
