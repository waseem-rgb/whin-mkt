import { Body, Controller, Get, HttpCode, Inject, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiError, type FieldProblem } from '../../errors/api-error.js';
import { type CompanyContext, CurrentCompany, Public, RequirePermission } from '../identity/session-context.js';
import { CONTACT_LANGUAGES, type ContactLanguage, isUuid, PURPOSES, type Purpose } from './contact-input.js';
import { CONSENT_FILTER_VALUES, type ContactQuery, ContactsService } from './contacts.service.js';
import { NoticesService } from './notices.service.js';
import { ContactProfileService } from './contact-profile.service.js';

/**
 * M01-01 / M01-03: contacts, their custom fields, duplicates and merge, consent and timeline.
 * contacts:view reads; contacts:edit writes; contacts:fields defines custom fields. Agency members
 * work only with contacts of their brands (checked in the service).
 */
@Controller('contacts')
export class ContactsController {
  constructor(
    @Inject(ContactsService) private readonly contacts: ContactsService,
    @Inject(ContactProfileService) private readonly profiles: ContactProfileService,
  ) {}

  /** GET /v1/contacts?q=&tag=&brand=&segment=&owner=&source=&country=&status=&consent.email=given&sort=&direction=&cursor=&limit= */
  @Get()
  @RequirePermission('contacts:view')
  list(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    return this.contacts.list(company, parseQuery(query));
  }

  @Post()
  @RequirePermission('contacts:edit')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.contacts.create(company, body);
  }

  @Get('custom-fields')
  @RequirePermission('contacts:view')
  async customFields(@CurrentCompany() company: CompanyContext) {
    return { items: await this.contacts.customFields(company.tenantId) };
  }

  @Post('custom-fields')
  @RequirePermission('contacts:fields')
  createField(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.contacts.saveCustomField(company, null, body);
  }

  @Patch('custom-fields/:id')
  @RequirePermission('contacts:fields')
  updateField(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.contacts.saveCustomField(company, id, body);
  }

  /** Live duplicate warning: GET /v1/contacts/check?email=&phone=&exceptId= */
  @Get('check')
  @RequirePermission('contacts:view')
  check(@CurrentCompany() company: CompanyContext, @Query() query: Record<string, unknown>) {
    const text = (value: unknown) => (typeof value === 'string' && value.length <= 254 ? value : undefined);
    return this.contacts.check(company, { email: text(query.email), phone: text(query.phone), exceptId: text(query.exceptId) });
  }

  @Get('duplicates')
  @RequirePermission('contacts:view')
  duplicates(@CurrentCompany() company: CompanyContext) {
    return this.contacts.duplicates(company);
  }

  /** { survivorId, mergedId } */
  @Post('merge')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  merge(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.contacts.merge(company, body);
  }

  /** M21-04: the merges this contact took part in. */
  @Get(':id/merges')
  @RequirePermission('contacts:view')
  merges(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.contacts.mergeHistory(company, id);
  }

  /** M21-04: undo a merge (on the surviving contact). */
  @Post(':id/merges/:mergeId/undo')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  unmerge(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Param('mergeId') mergeId: string) {
    return this.contacts.unmerge(company, id, mergeId);
  }

  /** M19-04: the profile summary (cached): who, where, brands, consent, lead score, last activity. */
  @Get(':id/profile')
  @RequirePermission('contacts:view')
  profile(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.profiles.forCompany(company, id);
  }

  @Get(':id')
  @RequirePermission('contacts:view')
  get(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.contacts.get(company, id);
  }

  @Patch(':id')
  @RequirePermission('contacts:edit')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.contacts.update(company, id, body);
  }

  /** Archive or restore: { status: "archived" | "active" }. */
  @Post(':id/status')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  setStatus(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.contacts.setStatus(company, id, body);
  }

  @Get(':id/consent')
  @RequirePermission('contacts:view')
  consent(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.contacts.consentHistory(company, id);
  }

  /** One give / withdraw / object: { purpose, status, source?, occurredAt?, noticeVersionId?, language?, ip?, userAgent?, proof? } */
  @Post(':id/consent')
  @HttpCode(201)
  @RequirePermission('contacts:edit')
  recordConsent(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.contacts.recordConsent(company, id, body);
  }

  @Get(':id/events')
  @RequirePermission('contacts:view')
  events(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Query('cursor') cursor?: string) {
    return this.contacts.timeline(company, id, cursor);
  }

  @Post(':id/events')
  @RequirePermission('contacts:edit')
  addEvent(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.contacts.addEvent(company, id, body);
  }

  /** "Retry" a failed CRM push. */
  @Post(':id/crm-sync')
  @HttpCode(200)
  @RequirePermission('contacts:edit')
  retryCrm(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.contacts.retryCrm(company, id);
  }
}

/** M01-04: privacy notices (notices:manage writes; contacts:view reads). */
@Controller('notices')
export class NoticesController {
  constructor(@Inject(NoticesService) private readonly notices: NoticesService) {}

  @Get()
  @RequirePermission('contacts:view')
  overview(@CurrentCompany() company: CompanyContext) {
    return this.notices.overview(company);
  }

  /** Contacts whose latest consent was given under an older version. */
  @Get('older-consents')
  @RequirePermission('contacts:view')
  olderConsents(@CurrentCompany() company: CompanyContext) {
    return this.notices.olderConsents(company);
  }

  /** A new draft: { language, title, body, effectiveFrom }. */
  @Post()
  @RequirePermission('notices:manage')
  create(@CurrentCompany() company: CompanyContext, @Body() body: unknown) {
    return this.notices.createDraft(company, body);
  }

  @Patch(':id')
  @RequirePermission('notices:manage')
  update(@CurrentCompany() company: CompanyContext, @Param('id') id: string, @Body() body: unknown) {
    return this.notices.updateDraft(company, id, body);
  }

  @Post(':id/publish')
  @HttpCode(200)
  @RequirePermission('notices:manage')
  publish(@CurrentCompany() company: CompanyContext, @Param('id') id: string) {
    return this.notices.publish(company, id);
  }
}

/** The public notice page's data (no sign-in): GET /v1/public/notices/:companyId/:lang */
@Controller('public/notices')
export class PublicNoticesController {
  constructor(@Inject(NoticesService) private readonly notices: NoticesService) {}

  @Get(':companyId/:language')
  @Public()
  get(@Param('companyId') companyId: string, @Param('language') language: string) {
    return this.notices.publicNotice(companyId, language);
  }
}

function parseQuery(query: Record<string, unknown>): ContactQuery {
  const problems: FieldProblem[] = [];
  const text = (field: string, max = 100): string | undefined => {
    const value = query[field];
    if (value === undefined || value === '') return undefined;
    if (typeof value !== 'string' || value.length > max) {
      problems.push({ field, code: 'field_invalid' });
      return undefined;
    }
    return value;
  };
  const out: ContactQuery = { q: text('q'), tag: text('tag', 50), source: text('source', 40), country: text('country', 2), cursor: text('cursor', 10) };
  for (const field of ['brand', 'owner', 'segment'] as const) {
    const value = text(field);
    if (value && !isUuid(value)) problems.push({ field, code: 'invalid_choice' });
    else out[field] = value;
  }
  const status = text('status');
  if (status && status !== 'active' && status !== 'archived') problems.push({ field: 'status', code: 'invalid_choice' });
  else out.status = status as ContactQuery['status'];
  const sort = text('sort');
  if (sort && !['name', 'created', 'updated'].includes(sort)) problems.push({ field: 'sort', code: 'invalid_choice' });
  else out.sort = sort as ContactQuery['sort'];
  const direction = text('direction');
  if (direction && direction !== 'asc' && direction !== 'desc') problems.push({ field: 'direction', code: 'invalid_choice' });
  else out.direction = direction as ContactQuery['direction'];
  const limit = text('limit');
  if (limit !== undefined) {
    const size = Number(limit);
    if (!Number.isInteger(size) || size < 1 || size > 200) problems.push({ field: 'limit', code: 'field_invalid' });
    else out.limit = size;
  }
  // consent.<purpose>=given|withdrawn|objected|none (Express may also give { consent: { email } }).
  const consent: Partial<Record<Purpose, string>> = {};
  const nested = typeof query.consent === 'object' && query.consent !== null ? (query.consent as Record<string, unknown>) : {};
  for (const purpose of PURPOSES) {
    const value = query[`consent.${purpose}`] ?? nested[purpose];
    if (value === undefined || value === '') continue;
    if (typeof value !== 'string' || !(CONSENT_FILTER_VALUES as readonly string[]).includes(value)) problems.push({ field: `consent.${purpose}`, code: 'invalid_choice' });
    else consent[purpose] = value;
  }
  out.consent = consent;
  if (problems.length) throw ApiError.invalidFields(problems);
  return out;
}

export const isContactLanguage = (value: unknown): value is ContactLanguage => (CONTACT_LANGUAGES as readonly unknown[]).includes(value);
