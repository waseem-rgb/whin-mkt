// M07-05: India's DLT template registrations on SMS templates (Settings › Channels › SMS). Each
// approved SMS template of a brand can carry the template id DLT gave it and the wording it was
// registered with ({#var#} placeholders). A broadcast refuses an India SMS without them, and the
// Compliance guard refuses any message whose text does not match the registered wording.
import { Inject, Injectable } from '@nestjs/common';
import { Database } from '../../database/database.js';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import type { Language } from '../../errors/messages.js';
import { AuditService } from '../audit/audit.service.js';
import { dltVariableCount, matchesDlt } from '../compliance/dlt-match.js';
import { isUuid, objectWithOnly } from '../contacts/contact-input.js';
import { renderText, sampleValues, type TemplateBody } from '../content/template-rules.js';
import { type CompanyContext, mayUseBrand } from '../identity/session-context.js';
import { MessagingChannelsService } from './messaging-channels.service.js';

type Row = { id: string; name: string; brand_id: string; language: Language; category: string; dlt_template_id: string | null; dlt_template_text: string | null; version: number | null; body: TemplateBody | null; brand: string };

@Injectable()
export class DltTemplatesService {
  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(MessagingChannelsService) private readonly channels: MessagingChannelsService,
  ) {}

  /** GET /v1/messaging/channels/:brandId/sms/dlt-templates — the brand's SMS templates and their DLT registration. */
  async list(company: CompanyContext, brandId: string) {
    return this.database.inTenant(company.tenantId, async (client) => {
      await this.channels.brand(client, company, brandId);
      const { rows } = await client.query<Row>(
        `SELECT i.id, i.name, i.brand_id, i.language, i.category, i.dlt_template_id, i.dlt_template_text, v.version, v.body, b.name AS brand
           FROM content.items i JOIN tenant.brands b ON b.id = i.brand_id
           LEFT JOIN LATERAL (SELECT version, body FROM content.item_versions WHERE item_id = i.id AND status = 'approved' ORDER BY version DESC LIMIT 1) v ON true
          WHERE i.kind = 'template' AND i.channel = 'sms' AND i.archived_at IS NULL AND i.brand_id = $1 ORDER BY lower(i.name)`,
        [brandId],
      );
      return { items: rows.map((row) => view(row)) };
    });
  }

  /** PUT /v1/messaging/dlt-templates/:templateId { dltTemplateId, registeredText } — both, or both empty to clear. */
  async save(company: CompanyContext, templateId: string, body: unknown) {
    if (!isUuid(templateId)) throw ApiError.notFound();
    const input = objectWithOnly(body ?? {}, ['dltTemplateId', 'registeredText']);
    const id = typeof input.dltTemplateId === 'string' ? input.dltTemplateId.trim() : '';
    const text = typeof input.registeredText === 'string' ? input.registeredText.replace(/\r\n/g, '\n').trim() : '';
    const problems: FieldProblem[] = [];
    if (id && !/^[0-9]{10,25}$/.test(id)) problems.push({ field: 'dltTemplateId', code: 'field_invalid' });
    if (id && !text) problems.push({ field: 'registeredText', code: 'field_required' });
    if (text && !id) problems.push({ field: 'dltTemplateId', code: 'field_required' });
    if (text.length > 2000) problems.push({ field: 'registeredText', code: 'field_too_long' });
    if (problems.length) throw ApiError.invalidFields(problems);
    return this.database.inTenant(company.tenantId, async (client) => {
      const before = (await client.query<{ name: string; brand_id: string; channel: string; dlt_template_id: string | null; dlt_template_text: string | null }>(
        `SELECT name, brand_id, channel, dlt_template_id, dlt_template_text FROM content.items WHERE id = $1 AND kind = 'template' FOR UPDATE`,
        [templateId],
      )).rows[0];
      if (!before || !mayUseBrand(company, before.brand_id) || before.channel !== 'sms') throw ApiError.notFound();
      await client.query(`UPDATE content.items SET dlt_template_id = $2, dlt_template_text = $3, updated_by = $4, updated_at = now() WHERE id = $1`, [templateId, id || null, text || null, company.userId]);
      await this.audit.record(client, {
        action: 'update',
        record: { type: 'content_template', id: templateId, label: before.name },
        before: { dltTemplateId: before.dlt_template_id, dltRegisteredText: before.dlt_template_text },
        after: { dltTemplateId: id || null, dltRegisteredText: text || null },
      });
      const { rows } = await client.query<Row>(
        `SELECT i.id, i.name, i.brand_id, i.language, i.category, i.dlt_template_id, i.dlt_template_text, v.version, v.body, b.name AS brand
           FROM content.items i JOIN tenant.brands b ON b.id = i.brand_id
           LEFT JOIN LATERAL (SELECT version, body FROM content.item_versions WHERE item_id = i.id AND status = 'approved' ORDER BY version DESC LIMIT 1) v ON true WHERE i.id = $1`,
        [templateId],
      );
      return view(rows[0]!);
    });
  }
}

/** The template with its registration and whether its approved text (sample values) fits the registered wording. */
function view(row: Row) {
  const sample = row.body ? renderText(row.body.body ?? '', { ...sampleValues(row.language, row.brand), store_link: 'https://shop.example/x' }) : null;
  return {
    id: row.id,
    name: row.name,
    language: row.language,
    category: row.category,
    approvedVersion: row.version,
    text: row.body?.body ?? null,
    dltTemplateId: row.dlt_template_id,
    registeredText: row.dlt_template_text,
    variables: row.dlt_template_text ? dltVariableCount(row.dlt_template_text) : 0,
    matches: sample !== null && row.dlt_template_text ? matchesDlt(sample, row.dlt_template_text) : null,
  };
}
