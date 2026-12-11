// M16: the public survey page /s/<token> (no sign-in, noindex). The token is either a personal
// invite token (43 characters; only its SHA-256 is stored) or the survey's public key (the hosted
// link and the embed, 16 characters). The page shows the brand, the survey's words in the person's
// language and the questions — never the contact's name, email or anything else about them.
// An answer through an invite is kept on the contact (timeline event, latest score and category)
// unless the survey is anonymous; through the hosted link it never names anyone.
// M16-03 follow-ups: a detractor gets a task (built-in pipeline, or WHIN-CRM when linked); a
// promoter who is a loyalty member gets a referral invite (email, marketing, through the gate) and
// sees their referral link on the thank-you screen.
import { Inject, Injectable, Logger } from '@nestjs/common';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { ContactEventsService } from '../contacts/contact-events.service.js';
import { objectWithOnly } from '../contacts/contact-input.js';
import { ChannelsService } from '../email/channels.service.js';
import { SendingGateService } from '../email/sending-gate.service.js';
import { SendsService } from '../email/sends.service.js';
import type { CompanyContext } from '../identity/session-context.js';
import { HONEYPOT } from '../leads/form-spam.js';
import { PipelineService } from '../messaging/pipeline.service.js';
import { PreferencesService } from '../privacy/preferences.service.js';
import { checkAnswers, composeReferral, fillBrand, hashToken, INVITE_TOKEN, type Lang, LANGS, PUBLIC_KEY, scoreOf, textIn } from './survey-rules.js';
import { loadSurvey, type SurveyRow } from './survey-sender.service.js';

type Found = { tenantId: string; survey: SurveyRow; invite: { id: string; contact_id: string | null; channel: 'email' | 'whatsapp'; language: Lang; status: string; expires_at: Date | null } | null };

@Injectable()
export class SurveyPublicService {
  private readonly logger = new Logger('SurveyPublic');

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(ContactEventsService) private readonly events: ContactEventsService,
    @Inject(PipelineService) private readonly pipeline: PipelineService,
    @Inject(SendingGateService) private readonly gate: SendingGateService,
    @Inject(ChannelsService) private readonly channels: ChannelsService,
    @Inject(SendsService) private readonly sends: SendsService,
    @Inject(PreferencesService) private readonly preferences: PreferencesService,
  ) {}

  private async find(token: unknown): Promise<Found> {
    const clean = typeof token === 'string' ? token.trim() : '';
    if (INVITE_TOKEN.test(clean)) {
      const hash = hashToken(clean);
      const { rows } = await this.database.pool.query<{ id: string | null }>('SELECT surveys.company_of_invite($1) AS id', [hash]);
      const tenantId = rows[0]?.id;
      if (!tenantId) throw new ApiError(404, 'survey_link_unknown');
      return this.database.inTenant(tenantId, async (client) => {
        const invite = (await client.query<NonNullable<Found['invite']> & { survey_id: string }>(`SELECT id, survey_id, contact_id, channel, language, status, expires_at FROM surveys.invites WHERE token_hash = $1`, [hash])).rows[0];
        const survey = invite ? await loadSurvey(client, invite.survey_id) : null;
        if (!invite || !survey) throw new ApiError(404, 'survey_link_unknown');
        return { tenantId, survey, invite };
      });
    }
    if (PUBLIC_KEY.test(clean)) {
      const { rows } = await this.database.pool.query<{ id: string | null }>('SELECT surveys.company_of_key($1) AS id', [clean]);
      const tenantId = rows[0]?.id;
      if (!tenantId) throw new ApiError(404, 'survey_link_unknown');
      return this.database.inTenant(tenantId, async (client) => {
        const id = (await client.query<{ id: string }>('SELECT id FROM surveys.surveys WHERE public_key = $1', [clean])).rows[0]?.id;
        const survey = id ? await loadSurvey(client, id) : null;
        if (!survey) throw new ApiError(404, 'survey_link_unknown');
        return { tenantId, survey, invite: null };
      });
    }
    throw new ApiError(404, 'survey_link_unknown');
  }

  private languageFor(found: Found, asked: unknown): Lang {
    const { survey } = found;
    if (LANGS.includes(asked as Lang) && survey.languages.includes(asked as Lang)) return asked as Lang;
    if (found.invite && survey.languages.includes(found.invite.language)) return found.invite.language;
    return survey.languages[0]!;
  }

  /** GET /v1/public/surveys/:token?lang= : what the page shows (no personal data). */
  async page(token: string, lang: unknown, now = new Date()) {
    const found = await this.find(token);
    const { survey, invite } = found;
    const language = this.languageFor(found, lang);
    const state = invite?.status === 'answered' ? 'answered' : invite && invite.expires_at && invite.expires_at <= now ? 'expired' : 'open';
    const fill = (text: string) => fillBrand(text, survey.brand_name);
    return {
      language,
      languages: survey.languages,
      brand: survey.brand_name,
      state,
      anonymous: survey.anonymous || !invite,
      title: fill(textIn(survey.title, language)),
      intro: fill(textIn(survey.intro, language)),
      thanks: fill(textIn(survey.thanks, language)),
      questions: survey.questions.map((question) => ({
        key: question.key,
        type: question.type,
        label: fill(textIn(question.label, language)),
        required: question.required,
        ...(question.options ? { options: question.options.map((option) => ({ key: option.key, label: textIn(option.label, language) })) } : {}),
        ...(question.showIf ? { showIf: question.showIf } : {}),
      })),
    };
  }

  /** POST /v1/public/surveys/:token/answer { answers, language, embed?, website } */
  async answer(token: string, body: unknown, now = new Date()): Promise<{ status: 'thanks'; referralUrl: string | null }> {
    const input = objectWithOnly(body, ['answers', 'language', 'embed', HONEYPOT]);
    const found = await this.find(token);
    if (typeof input[HONEYPOT] === 'string' && input[HONEYPOT].trim() !== '') return { status: 'thanks', referralUrl: null };
    const { survey, invite, tenantId } = found;
    if (invite?.status === 'answered') throw new ApiError(409, 'survey_already_answered');
    if (invite?.expires_at && invite.expires_at <= now) throw new ApiError(410, 'survey_link_expired');
    const checked = checkAnswers(survey.questions, input.answers);
    if (checked.problems.length) throw ApiError.invalidFields(checked.problems);
    if (!Object.keys(checked.answers).length) throw ApiError.invalidFields([{ field: 'answers', code: 'field_required' }]);
    const language = this.languageFor(found, input.language);
    const { score, category } = scoreOf(survey.questions, checked.answers);
    // Anonymous surveys and the hosted link keep nobody with the answer (WD-216).
    const contactId = invite && !survey.anonymous ? (invite.contact_id ?? null) : null;
    const via = invite ? invite.channel : input.embed === true ? 'embed' : 'link';
    // M16 review MUST-FIX 1: for an anonymous survey nothing carries a time that could join the
    // invite to the answer — the invite is marked answered without a time, and the answer's time is
    // cut to the hour.
    const submittedAt = survey.anonymous ? new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000) : now;
    const saved = await this.database.inTenant(tenantId, async (client) => {
      if (invite) {
        const claimed = await client.query(`UPDATE surveys.invites SET status = 'answered', answered_at = $2 WHERE id = $1 AND status <> 'answered'`, [invite.id, survey.anonymous ? null : now]);
        if (!claimed.rowCount) throw new ApiError(409, 'survey_already_answered');
      }
      const { rows } = await client.query<{ id: string }>(
        `INSERT INTO surveys.responses (survey_id, invite_id, contact_id, via, language, score, category, answers, submitted_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
        [survey.id, contactId ? invite!.id : null, contactId, via, language, score, category, JSON.stringify(checked.answers), submittedAt],
      );
      const id = rows[0]!.id;
      if (contactId) {
        // The answer on the contact: its timeline (segments and journeys see it) — no free text.
        await this.events.record(client, { contactId, type: 'survey_answered', occurredAt: now, channel: invite!.channel, source: 'survey', summary: { survey: survey.name, surveyId: survey.id, kind: survey.kind, score, category } });
      }
      await this.audit.record(client, { action: 'create', actor: SYSTEM, record: { type: 'survey_response', id, label: survey.name }, after: { surveyId: survey.id, via, score, category, anonymous: !contactId } });
      return { id };
    });
    let referralUrl: string | null = null;
    if (contactId && category === 'detractor' && survey.detractor_task) await this.detractorTask(survey, saved.id, contactId, score, now);
    if (contactId && category === 'promoter' && survey.promoter_referral) referralUrl = await this.promoterReferral(survey, saved.id, contactId, language, now);
    return { status: 'thanks', referralUrl };
  }

  /** M16-03: the detractor's task — WHIN-CRM when linked, else the built-in pipeline (ADR-0002). */
  private async detractorTask(survey: SurveyRow, responseId: string, contactId: string, score: number | null, now: Date) {
    try {
      const owner = await this.database.inTenant(survey.tenant_id, async (client) => (survey.created_by ? ((await client.query<{ id: string; name: string; email: string }>('SELECT u.id, u.name, u.email FROM identity.users u JOIN identity.memberships m ON m.user_id = u.id WHERE u.id = $1', [survey.created_by])).rows[0] ?? null) : null));
      const actor: CompanyContext = { tenantId: survey.tenant_id, role: 'owner', userId: survey.created_by ?? '00000000-0000-0000-0000-000000000000', userName: `Survey: ${survey.name}`.slice(0, 200), permissions: [], brandIds: null };
      const task = await this.pipeline.create(actor, {
        kind: 'task',
        brandId: survey.brand_id,
        contactId,
        conversationId: null,
        title: `Call back: unhappy customer (${survey.name}, score ${score ?? '–'})`.slice(0, 200),
        note: `Survey: ${survey.name}. Read the answer in Surveys before calling.`.slice(0, 2000),
        owner: owner ? { id: owner.id, name: owner.name, email: owner.email } : null,
        dueOn: new Date(now.getTime() + survey.task_due_days * 86_400_000).toISOString().slice(0, 10),
        source: 'survey',
        consentBasis: 'service_reply_only',
      });
      await this.database.inTenant(survey.tenant_id, (client) => client.query(`UPDATE surveys.responses SET task_id = $2, task_system = $3, follow_up = 'task_created' WHERE id = $1`, [responseId, task.id, task.system]));
    } catch (error) {
      this.logger.warn(`Detractor task failed: ${(error as Error).message.split('\n')[0]}`);
      await this.database.inTenant(survey.tenant_id, (client) => client.query(`UPDATE surveys.responses SET follow_up = 'task_failed' WHERE id = $1`, [responseId])).catch(() => {});
    }
  }

  /**
   * M16-03: the promoter's referral invite. Only for an active member of the company's loyalty
   * programme with referrals on (they have a referral code); the email is marketing (WD-213).
   * Only when the programme is the survey's brand's (review CW-8): the email goes out under the
   * survey brand's name, so another brand's programme gets nothing ('not_member').
   * Returns the referral page for the thank-you screen (null when there is none).
   */
  private async promoterReferral(survey: SurveyRow, responseId: string, contactId: string, language: Lang, now: Date): Promise<string | null> {
    const mark = (status: string) => this.database.inTenant(survey.tenant_id, (client) => client.query(`UPDATE surveys.responses SET referral_status = $2 WHERE id = $1`, [responseId, status])).catch(() => {});
    try {
      const member = await this.database.inTenant(survey.tenant_id, async (client) => {
        const exists = (await client.query<{ found: string | null }>(`SELECT to_regclass('loyalty.members')::text AS found`)).rows[0]?.found;
        if (!exists) return null;
        return (
          (
            await client.query<{ referral_code: string; email: string | null }>(
              `SELECT m.referral_code, c.email FROM loyalty.members m JOIN loyalty.programmes p ON p.tenant_id = m.tenant_id JOIN contacts.contacts c ON c.id = m.contact_id
                WHERE m.contact_id = $1 AND m.status = 'active' AND m.referral_code IS NOT NULL AND p.status = 'active' AND p.referral_enabled AND p.brand_id = $2`,
              [contactId, survey.brand_id],
            )
          ).rows[0] ?? null
        );
      });
      if (!member) {
        await mark('not_member');
        return null;
      }
      const link = `${this.config.webOrigin}/ref/${member.referral_code}`;
      if (!member.email) {
        await mark('no_email');
        return link;
      }
      const setup = await this.database.inTenant(survey.tenant_id, async (client) => ({
        domain: (await client.query<{ domain: string }>(`SELECT domain FROM email.sending_domains WHERE brand_id = $1 ORDER BY (status = 'verified') DESC, domain LIMIT 1`, [survey.brand_id])).rows[0]?.domain ?? null,
        config: await this.channels.configRow(client, survey.brand_id),
      }));
      if (!setup.domain || !setup.config) {
        await mark('blocked');
        return link;
      }
      const from = `feedback@${setup.domain}`;
      const decision = await this.gate.check(survey.tenant_id, { brandId: survey.brand_id, from, recipients: [{ email: member.email, contactId }], category: 'promotional', hasUnsubscribeLink: true }, language, now);
      if (!decision.allowed || !decision.recipients[0]?.allowed) {
        await mark('blocked');
        return link;
      }
      // M20 fix round 1: the Send Governor's place is released unless the email went out.
      const admitted = decision.recipients[0]?.governorRef ?? null;
      let sent = false;
      try {
        const headers = await this.preferences.headersFor(survey.tenant_id, contactId, survey.brand_id);
        const email = composeReferral(language, { brand: survey.brand_name, link, unsubscribeUrl: headers['List-Unsubscribe'].replace(/^<|>$/g, '') });
        const answer = await this.sends.deliver(setup.config, {
          headers: { 'List-Unsubscribe': headers['List-Unsubscribe'], 'List-Unsubscribe-Post': headers['List-Unsubscribe-Post'] },
          from: { email: from, name: survey.brand_name },
          to: { email: member.email },
          subject: email.subject,
          html: email.html,
          text: email.text,
          metadata: { whin_survey: survey.id },
        });
        sent = !answer.failure;
        await mark(answer.failure ? 'failed' : 'sent');
      } finally {
        if (!sent) await this.gate.release(survey.tenant_id, admitted);
      }
      return link;
    } catch (error) {
      this.logger.warn(`Promoter referral failed: ${(error as Error).message.split('\n')[0]}`);
      await mark('failed');
      return null;
    }
  }
}
