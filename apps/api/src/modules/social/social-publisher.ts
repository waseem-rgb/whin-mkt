// M12-01, M12-02: the social background job, inside the API every 15 seconds (not under tests: they
// call runCompany with a clock). For each company with social work:
// 1. the token check (at most every 10 minutes per company): refresh, warn before expiry, mark
//    expired accounts "Needs reconnect" (SocialAccountsService.checkTokens);
// 2. a version left "publishing" by a stopped process is failed (interrupted): it may have gone out,
//    so it is never published twice;
// 3. approved posts whose time has come are claimed version by version (the outbox: claimed in one
//    transaction, published, the answer saved in another) and published through the network's
//    provider (the mock on this computer). A refused token marks the account "Needs reconnect"; a
//    temporary failure is tried again after 1, 5 and 15 minutes; after the last try (or a permanent
//    failure) the version is Failed and the Inbox is told (social.publish-failed). The post is
//    Published when every version is, Failed when any failed.
// M12-03 / M12-04: the same job sends the inbox's queued answers (the outbox) and, about every 15
// minutes per company, asks the listening source for new mentions (then the spike check and the
// weekly summary).
// Public posts are not messages to a person: the promotional window does not apply (WD-150, the
// country pack says so); their text passed the brand checks and an approval before.
import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import type pg from 'pg';
import { Database } from '../../database/database.js';
import { AGENTS } from '../ai/agents.js';
import { AuditService, SYSTEM } from '../audit/audit.service.js';
import { InboxService } from '../inbox/inbox.service.js';
import { ACCOUNT_SELECT, type AccountRow, SocialAccountsService } from './social-accounts.service.js';
import { SocialInboxService } from './social-inbox.service.js';
import { SocialListeningService } from './social-listening.service.js';
import { finalText } from './social-networks.js';
import type { PublishResult } from './social-providers.js';
import { POST_SELECT, type PostRow, type TargetRow } from './social-posts.service.js';
import { onlyActive } from '../platform/site-settings.js';

export const SOCIAL_PUBLISH_FAILED = 'social.publish-failed';
export const SOCIAL_TICK_SECONDS = 15;
/** Minutes before the 2nd, 3rd and 4th try of a temporary failure (WD-151). */
export const RETRY_MINUTES = [1, 5, 15];
const INTERRUPTED_AFTER_MS = 10 * 60_000;
const TOKEN_CHECK_EVERY_MS = 10 * 60_000;
const LISTENING_EVERY_MS = 15 * 60_000;
const NO_COMPANY = '00000000-0000-0000-0000-000000000000';
const NOBODY = '00000000-0000-0000-0000-000000000000';

export type SocialRunOptions = { now?: Date; only?: string[] };

@Injectable()
export class SocialPublisher implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('SocialPublisher');
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<unknown> | null = null;
  private readonly tokensCheckedAt = new Map<string, number>();
  private readonly listenedAt = new Map<string, number>();

  constructor(
    @Inject(Database) private readonly database: Database,
    @Inject(AuditService) private readonly audit: AuditService,
    @Inject(InboxService) private readonly inbox: InboxService,
    @Inject(SocialAccountsService) private readonly accounts: SocialAccountsService,
    @Inject(SocialInboxService) private readonly socialInbox: SocialInboxService,
    @Inject(SocialListeningService) private readonly listening: SocialListeningService,
  ) {}

  onModuleInit(): void {
    this.inbox.registerType(SOCIAL_PUBLISH_FAILED, {
      permission: 'sends:send',
      notice: true,
      describe: {
        name: { en: 'Social post failed', ar: 'تعذّر نشر منشور اجتماعي', hi: 'सोशल पोस्ट विफल' },
        fields: {
          post: { en: 'Post', ar: 'المنشور', hi: 'पोस्ट' },
          account: { en: 'Account', ar: 'الحساب', hi: 'खाता' },
          network: { en: 'Network', ar: 'الشبكة', hi: 'नेटवर्क' },
          tries: { en: 'Tries', ar: 'المحاولات', hi: 'कोशिशें' },
        },
        reasons: {
          social_publish_failed: {
            en: '{post} could not be published on {account} ({network}) after {tries} tries. Open the post in Social media and choose Try again.',
            ar: 'تعذّر نشر {post} على {account} ({network}) بعد {tries} محاولات. افتح المنشور في وسائل التواصل الاجتماعي واختر «إعادة المحاولة».',
            hi: '{post} को {tries} कोशिशों के बाद भी {account} ({network}) पर प्रकाशित नहीं किया जा सका। सोशल मीडिया में पोस्ट खोलें और फिर से आज़माएँ चुनें।',
          },
          social_publish_no_access: {
            en: '{post} was not published on {account} ({network}): {person}, who sent it for approval, may no longer post to this account. Someone who may post to it can choose Try again on the post.',
            ar: 'لم يُنشر {post} على {account} ({network}): لم يعد {person}، الذي أرسله للاعتماد، مسموحًا له بالنشر على هذا الحساب. يمكن لمن يُسمح له بالنشر عليه اختيار «إعادة المحاولة» في المنشور.',
            hi: '{post} {account} ({network}) पर प्रकाशित नहीं हुई: इसे मंज़ूरी के लिए भेजने वाले {person} अब इस खाते पर पोस्ट नहीं कर सकते। जो इस पर पोस्ट कर सकता है, वह पोस्ट पर फिर से आज़माएँ चुन सकता है।',
          },
          social_publish_reconnect: {
            en: '{post} could not be published on {account} ({network}): access to the account has ended. Reconnect it, then choose Try again on the post.',
            ar: 'تعذّر نشر {post} على {account} ({network}): انتهت صلاحية الوصول إلى الحساب. أعد ربطه ثم اختر «إعادة المحاولة» في المنشور.',
            hi: '{post} को {account} ({network}) पर प्रकाशित नहीं किया जा सका: खाते की पहुँच ख़त्म हो गई है। इसे दोबारा जोड़ें, फिर पोस्ट पर फिर से आज़माएँ चुनें।',
          },
        },
      },
    });
    if (process.env.NODE_ENV === 'test' || process.env.VITEST) return;
    const run = () => {
      if (this.running) return;
      this.running = this.runEverywhere()
        .catch((error: Error) => this.logger.warn(`Social run failed: ${error.message.split('\n')[0]}`))
        .finally(() => (this.running = null));
    };
    setTimeout(run, 8_000).unref();
    this.timer = setInterval(run, SOCIAL_TICK_SECONDS * 1000);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  async runEverywhere(options: SocialRunOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const rows = await onlyActive(this.database.pool, (await this.database.inTenant(NO_COMPANY, (client) => client.query<{ id: string }>('SELECT social.companies_with_work($1) AS id', [now]))).rows);
    let published = 0;
    for (const { id } of rows) {
      const last = this.tokensCheckedAt.get(id) ?? 0;
      if (now.getTime() - last >= TOKEN_CHECK_EVERY_MS) {
        this.tokensCheckedAt.set(id, now.getTime());
        await this.accounts.checkTokens(id, now).catch((error: Error) => this.logger.warn(`Token check failed: ${error.message.split('\n')[0]}`));
      }
      published += await this.runCompany(id, options);
      await this.socialInbox.deliver(id, { now }).catch((error: Error) => this.logger.warn(`Social answers failed: ${error.message.split('\n')[0]}`));
      if (now.getTime() - (this.listenedAt.get(id) ?? 0) >= LISTENING_EVERY_MS) {
        this.listenedAt.set(id, now.getTime());
        await this.listening.poll(id, { now }).catch((error: Error) => this.logger.warn(`Listening failed: ${error.message.split('\n')[0]}`));
      }
    }
    return published;
  }

  /** One company's due posts. Returns how many versions were published. */
  async runCompany(tenantId: string, options: SocialRunOptions = {}): Promise<number> {
    const now = options.now ?? new Date();
    const only = options.only ?? null;
    // 2. interrupted versions: never published twice.
    await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<{ post_id: string }>(
        `UPDATE social.post_targets SET status = 'failed', last_error = 'interrupted' WHERE status = 'publishing' AND claimed_at < $1 AND ($2::uuid[] IS NULL OR post_id = ANY($2)) RETURNING post_id`,
        [new Date(now.getTime() - INTERRUPTED_AFTER_MS), only],
      );
      for (const postId of new Set(rows.map((row) => row.post_id))) await this.settle(client, postId, now);
    });
    // 3. claim what is due.
    const claimed = await this.database.inTenant(tenantId, async (client) => {
      const { rows } = await client.query<TargetRow>(
        `UPDATE social.post_targets t SET status = 'publishing', claimed_at = $1, attempts = t.attempts + 1
          WHERE t.id IN (SELECT t2.id FROM social.post_targets t2 JOIN social.posts p ON p.id = t2.post_id
                          WHERE p.status IN ('scheduled', 'publishing') AND p.removed_at IS NULL AND p.scheduled_at <= $1
                            AND t2.status = 'pending' AND (t2.next_attempt_at IS NULL OR t2.next_attempt_at <= $1)
                            AND ($2::uuid[] IS NULL OR p.id = ANY($2))
                          ORDER BY p.scheduled_at LIMIT 50 FOR UPDATE OF t2 SKIP LOCKED)
          RETURNING t.*`,
        [now, only],
      );
      if (rows.length) await client.query(`UPDATE social.posts SET status = 'publishing', updated_at = now() WHERE id = ANY($1::uuid[]) AND status = 'scheduled'`, [[...new Set(rows.map((row) => row.post_id))]]);
      return rows;
    });
    let published = 0;
    for (const target of claimed) if (await this.publishOne(tenantId, target, now)) published += 1;
    return published;
  }

  private async publishOne(tenantId: string, target: TargetRow, now: Date): Promise<boolean> {
    const { post, account, media, allowed, publisherName } = await this.database.inTenant(tenantId, async (client) => {
      const post = (await client.query<PostRow>(`${POST_SELECT} WHERE p.id = $1`, [target.post_id])).rows[0]!;
      let account = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [target.account_id])).rows[0]!;
      // A short token (X, YouTube) that ran out since the last check is renewed first.
      if (account.status === 'connected' && account.refresh_token_sealed && account.token_expires_at && account.token_expires_at.getTime() <= now.getTime() + 60_000) {
        await this.accounts.refresh(client, account, now);
        account = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1`, [target.account_id])).rows[0]!;
      }
      const ids = target.asset_ids ?? post.asset_ids;
      const media = ids.length ? (await client.query<{ name: string; content_type: string }>('SELECT name, content_type FROM content.assets WHERE id = ANY($1::uuid[])', [ids])).rows : [];
      // M12 system test MF2: the person who sent it for approval must still be allowed to post here.
      const publisher = post.publish_by ?? post.submitted_by ?? post.created_by;
      const allowed = await this.accounts.personMayPost(client, publisher, account);
      const publisherName = allowed || !publisher ? '' : ((await client.query<{ name: string }>('SELECT name FROM identity.users WHERE id = $1', [publisher])).rows[0]?.name ?? '');
      return { post, account, media, allowed, publisherName };
    });
    let result: PublishResult | { ok: false; code: 'no_access'; retry: false };
    if (account.status === 'disconnected') result = { ok: false, code: 'rejected', retry: false };
    else if (!allowed) result = { ok: false, code: 'no_access', retry: false };
    else if (account.status === 'needs_reconnect' || !account.token_expires_at || account.token_expires_at.getTime() <= now.getTime()) result = { ok: false, code: 'token_expired', retry: false };
    else {
      const text = finalText(target.text ?? post.base_text, post.link_url ? target.short_url : null);
      try {
        result = this.accounts.providers[account.network].publish({ accessToken: this.accounts.accessToken(account) ?? '', account: { externalId: account.external_id, handle: account.handle, displayName: account.display_name }, text, title: target.title, media: media.map((item) => ({ name: item.name, contentType: item.content_type })) }, now);
      } catch {
        result = { ok: false, code: 'temporary', retry: true };
      }
    }
    await this.database.inTenant(tenantId, async (client) => {
      const label = `${post.name} · ${account.display_name} (${account.network})`;
      if (result.ok) {
        await client.query(
          `UPDATE social.post_targets SET status = 'published', external_id = $2, external_url = $3, published_at = $4, reach = $5, engagement = $6, last_error = NULL, next_attempt_at = NULL WHERE id = $1`,
          [target.id, result.externalId, result.url, now, result.metrics.reach, result.metrics.engagement],
        );
        await this.audit.record(client, { action: 'publish', record: { type: 'social_post', id: post.id, label }, after: { network: account.network, account: account.handle, url: result.url, attempt: target.attempts }, actor: SYSTEM });
      } else if (result.retry && target.attempts <= RETRY_MINUTES.length) {
        const wait = RETRY_MINUTES[target.attempts - 1]!;
        await client.query(`UPDATE social.post_targets SET status = 'pending', last_error = $2, next_attempt_at = $3 WHERE id = $1`, [target.id, result.code, new Date(now.getTime() + wait * 60_000)]);
      } else {
        const lastError = account.status === 'disconnected' ? 'account_disconnected' : result.code;
        await client.query(`UPDATE social.post_targets SET status = 'failed', last_error = $2, next_attempt_at = NULL WHERE id = $1`, [target.id, lastError]);
        if (result.code === 'token_expired') {
          const locked = (await client.query<AccountRow>(`${ACCOUNT_SELECT} WHERE a.id = $1 FOR UPDATE OF a`, [account.id])).rows[0]!;
          await this.accounts.markNeedsReconnect(client, locked, 'publish_refused');
        }
        const person = { id: post.submitted_by ?? post.created_by ?? NOBODY, name: post.submitted_by_name ?? (post.created_by_name || AGENTS.social.name) };
        const requestId = await this.inbox.raise(client, {
          type: SOCIAL_PUBLISH_FAILED,
          title: `${post.name}: not published on ${account.network}`.slice(0, 200),
          record: { type: 'social_post', id: post.id, label: post.name },
          requestedBy: { type: 'agent', agentName: AGENTS.social.name, onBehalfOf: person },
          after: { post: post.name, account: `${account.display_name} ${account.handle}`, network: account.network, tries: String(target.attempts) },
          reasons: [
            result.code === 'token_expired'
              ? { code: 'social_publish_reconnect', params: { post: post.name.slice(0, 120), account: account.display_name.slice(0, 120), network: account.network } }
              : result.code === 'no_access'
                ? { code: 'social_publish_no_access', params: { post: post.name.slice(0, 120), account: account.display_name.slice(0, 120), network: account.network, person: (publisherName || person.name).slice(0, 120) } }
                : { code: 'social_publish_failed', params: { post: post.name.slice(0, 120), account: account.display_name.slice(0, 120), network: account.network, tries: target.attempts } },
          ],
          risk: 'low',
        });
        await client.query('UPDATE social.post_targets SET failure_request_id = $2 WHERE id = $1', [target.id, requestId]);
        await this.audit.record(client, { action: 'publish', record: { type: 'social_post', id: post.id, label }, after: { network: account.network, account: account.handle, outcome: 'failed', reason: lastError, attempts: target.attempts }, actor: SYSTEM });
      }
      await this.settle(client, post.id, now);
    });
    return result.ok;
  }

  /** The post's status from its versions: Publishing while any waits, then Failed (any failed) or Published. */
  private async settle(client: pg.PoolClient, postId: string, now: Date): Promise<void> {
    const { rows } = await client.query<{ status: string; n: number }>('SELECT status, count(*)::int AS n FROM social.post_targets WHERE post_id = $1 GROUP BY status', [postId]);
    const count = (status: string) => rows.find((row) => row.status === status)?.n ?? 0;
    if (count('pending') + count('publishing') > 0) return;
    const status = count('failed') > 0 ? 'failed' : count('published') > 0 ? 'published' : null;
    if (!status) return;
    await client.query(`UPDATE social.posts SET status = $2, published_at = CASE WHEN $2 = 'published' THEN $3 ELSE published_at END, updated_at = now() WHERE id = $1 AND status IN ('scheduled', 'publishing')`, [postId, status, now]);
  }
}
