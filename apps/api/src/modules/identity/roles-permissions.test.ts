// M00-05: roles, permissions, Agency brands, member changes and approval limits over the whole API.
import { type INestApplication, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants.js';
import { ModulesContainer } from '@nestjs/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, ORIGIN, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { ApprovalLimitsService } from './approval-limits.service.js';
import { InvitationsService } from './invitations.service.js';
import { type Permission, PERMISSIONS, roleHas } from './permissions.js';
import type { RoleKey } from './roles.js';
import { PERMISSION_METADATA, PUBLIC_METADATA, SIGNED_IN_ONLY_METADATA } from './session-context.js';

type Route = { method: string; path: string; permission?: Permission; signedInOnly: boolean; isPublic: boolean };

const SOME_ID = '0b0b0b0b-0000-4000-8000-000000000000';

/** Every route of the app, read from the controllers' metadata (new controllers are included). */
function routesOf(app: INestApplication): Route[] {
  const routes: Route[] = [];
  for (const module of app.get(ModulesContainer).values()) {
    for (const wrapper of module.controllers.values()) {
      const controller = wrapper.metatype as (new (...args: never[]) => unknown) | null;
      if (!controller) continue;
      const base = String(Reflect.getMetadata(PATH_METADATA, controller) ?? '');
      const prototype = controller.prototype as Record<string, unknown>;
      for (const name of Object.getOwnPropertyNames(prototype)) {
        const handler = prototype[name];
        if (name === 'constructor' || typeof handler !== 'function') continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        const paths = Reflect.getMetadata(PATH_METADATA, handler) as string | string[] | undefined;
        if (method === undefined || paths === undefined) continue;
        const meta = <T>(key: string) => (Reflect.getMetadata(key, handler) ?? Reflect.getMetadata(key, controller)) as T | undefined;
        for (const path of [paths].flat()) {
          const full = `/${[base, path].filter((part) => part && part !== '/').join('/')}`.replace(/\/+/g, '/');
          routes.push({
            method: RequestMethod[method]!,
            path: base === 'health' ? full : `/v1${full === '/' ? '' : full}`,
            permission: meta<Permission>(PERMISSION_METADATA),
            signedInOnly: meta<boolean>(SIGNED_IN_ONLY_METADATA) === true,
            isPublic: meta<boolean>(PUBLIC_METADATA) === true,
          });
        }
      }
    }
  }
  return routes;
}

function call(agent: request.Agent, route: Route) {
  const path = route.path.replace(/:key/g, 'marketer').replace(/:[a-zA-Z]+/g, SOME_ID);
  const method = route.method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
  const test = agent[method](path);
  return method === 'get' || method === 'delete' ? test : test.send({});
}

describe('roles and permissions (M00-05)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  const as = {} as Record<RoleKey, request.Agent>;
  let desertOwner: request.Agent;
  let ids: Record<string, string>;
  let brands: Record<string, string>;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    as.owner = await signedIn(app, mailer, LOTUS_OWNER);
    as.marketing_manager = await signedIn(app, mailer, LOTUS_MANAGER);
    as.marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    as.viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    as.agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    // The agency works in Desert Bloom first (oldest membership): open Lotus Retail.
    await as.agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    const found = await asAdmin(async (admin) => {
      const users = await admin.query<{ id: string; email: string }>('SELECT id, email FROM identity.users');
      const brandRows = await admin.query<{ id: string; name: string }>('SELECT id, name FROM tenant.brands');
      return {
        ids: Object.fromEntries(users.rows.map((row) => [row.email, row.id])),
        brands: Object.fromEntries(brandRows.rows.map((row) => [row.name, row.id])),
      };
    });
    ids = found.ids;
    brands = found.brands;
  });
  afterAll(async () => {
    await app.close();
  });

  describe('every endpoint is protected (R-ROLE-1)', () => {
    it('every route says @RequirePermission, @SignedInOnly or @Public', () => {
      const routes = routesOf(app);
      expect(routes.length).toBeGreaterThan(15);
      const undeclared = routes.filter((route) => !route.permission && !route.signedInOnly && !route.isPublic);
      expect(undeclared.map((route) => `${route.method} ${route.path}`)).toEqual([]);
      // Public only where signing in is not possible yet.
      expect(routes.filter((route) => route.isPublic && route.path.startsWith('/v1')).map((route) => `${route.method} ${route.path}`).sort()).toEqual([
        'GET /v1/invitation',
        // M00-10: signed by the sending system (HMAC), not a session.
        'POST /v1/integrations/:system/webhooks',
        'POST /v1/invitation/accept',
        // M00-11: sign-up and password reset happen before anyone can sign in.
        'POST /v1/password/forgot',
        'POST /v1/password/reset',
      'POST /v1/platform/authenticator/setup',
      'POST /v1/platform/authenticator/verify',
        // M01-04: the public privacy notice.
        'GET /v1/public/notices/:companyId/:language',
        // M01-08: the preference centre and one-click unsubscribe (the signed link is the key).
        'GET /v1/public/preferences/:token',
        // M07-07: the push subscribe prompt (the public site key names the brand).
        'GET /v1/public/push/:siteKey',
        // M26-06: the live email picture (the signed token is the key).
        'GET /v1/public/live/:file',
        // M27-01: a real A/B message's open pixel and click addresses (the signed token is the key).
        'GET /v1/public/ab/o/:token',
        'GET /v1/public/ab/c/:token',
        'GET /v1/sign-up',
        // Hosted test site: whether sign-up is open (the sign-up page's "closed" message), and the
        // platform admin portal, whose own guard answers 404 to anyone but a platform admin.
        'GET /v1/sign-up/status',
        'GET /v1/platform/overview',
        'PUT /v1/platform/sign-up',
        'GET /v1/platform/companies',
        'GET /v1/platform/companies/:id',
        'PUT /v1/platform/companies/:id/status',
        'DELETE /v1/platform/companies/:id',
        'POST /v1/platform/reset',
        'GET /v1/platform/audit',
        // M19-01: the background loops' health (platform admins only, same guard).
        'GET /v1/platform/background',
        // M19-02: the job queue, with retry and cancel (platform admins only).
        'GET /v1/platform/jobs',
        'POST /v1/platform/jobs/:id/retry',
        'POST /v1/platform/jobs/:id/cancel',
      'GET /v1/platform/authenticator',
        'POST /v1/public/preferences/:token',
        'POST /v1/public/preferences/:token/requests',
        'POST /v1/public/privacy-confirm/:token',
        'POST /v1/public/push-confirm/:token',
        'POST /v1/public/push/:siteKey/subscribe',
        'POST /v1/public/push/:siteKey/unsubscribe',
        'POST /v1/public/unsubscribe/:token',
        'POST /v1/sign-up',
        'POST /v1/sign-up/confirm',
        // M06-06: email provider events, signed by the provider (checked per provider), not a session.
        'POST /v1/email/webhooks/:configId',
        // M20-05: the channels' provider webhooks (signed per provider).
        'POST /v1/channels/webhooks/:providerId',
        // M06-04: the one-click unsubscribe link of a sent email (the signed link is the key).
        'GET /v1/public/email/unsubscribe/:token',
        'POST /v1/public/email/unsubscribe/:token',
        // M06-05: the tracked-link address of a sent email (the signed link is the key).
        'GET /v1/public/email/click/:token',
        // M07-09: WhatsApp / SMS provider events (signed by the provider) and Meta's verify-token handshake.
        'GET /v1/messaging/webhooks/:configId',
        'POST /v1/messaging/webhooks/:configId',
        // M08-01: the public form and its double opt-in link (the public key / signed link is the key).
        'GET /v1/public/event-tickets/:token',
        'GET /v1/public/event-tickets/:token/calendar.ics',
        'GET /v1/public/events/:key',
        'GET /v1/public/forms/:key',
        'POST /v1/public/forms/:key/submit',
        'POST /v1/public/event-confirm/:token',
        'POST /v1/public/event-tickets/:token/cancel',
        'POST /v1/public/events/:key/register',
        'POST /v1/public/form-confirm/:token',
        // M08-09: the lead webhook / Zapier / Make (signed with the source's secret, plus its API key).
        'POST /v1/public/lead-sources/:id',
        // M09-02: signed API enrolment into a live journey (the journey's secret is the key).
        'POST /v1/public/journeys/:id/enrol',
        // M08-06 / M08-08: ad platform lead webhooks (signed by Meta / Google / LinkedIn) with Meta's and
        // LinkedIn's subscription check, and the telephony provider's signed missed calls.
        'GET /v1/public/ad-leads/:id',
        'POST /v1/public/ad-leads/:id',
        'POST /v1/public/missed-calls/:id',
        // M08-07: a lead site's signed webhook (enquiries and forwarded notification emails).
        'POST /v1/public/site-leads/:id',
        // M12-03: the social networks' webhook, signed by the network (Whinora-Signature HMAC).
        'POST /v1/public/social-webhooks/:accountId',
        // M08-02 / M08-03: published landing pages, the site script and its hits, pop-up frames, and
        // the unguessable public picture addresses (the public key / token is the key; nothing private).
        'GET /v1/public/assets/:token',
        'GET /v1/public/pages/:site/:page',
        'GET /v1/public/popups/:id/:variant',
        'GET /v1/public/sites/:siteKey/hit',
        'GET /v1/public/sites/:siteKey/script',
        'GET /v1/public/sites/by-host',
        // M11-01 / M11-02 / M11-03: the site script's hits and consent choices (the public site key is
        // the key; nothing comes back) and the short links (/l/<code>; the code is the key).
        'GET /v1/public/sites/:siteKey/collect',
        'GET /v1/public/sites/:siteKey/consent',
        'GET /v1/public/links/:code',
        // M14-02: the registrant's "Pay now" and receipt (the signed ticket link is the key), the local
        // mock gateway's hosted checkout and its signed webhook, and the mock WHIN-Finance pay page
        // (signed links; refused in production).
        'GET /v1/public/event-tickets/:token/receipt.pdf',
        'POST /v1/public/event-tickets/:token/pay',
        'GET /v1/public/mock-gateway/checkouts/:token',
        'POST /v1/public/mock-gateway/checkouts/:token/complete',
        'POST /v1/public/payment-webhooks/mock-gateway/:companyId',
        'GET /v1/public/mock-finance/pay/:token',
        'POST /v1/public/mock-finance/pay/:token',
        // M15-03: the referral page and joining through it (the referral code names the programme).
        'GET /v1/public/referrals/:code',
        'POST /v1/public/referrals/:code/join',
        // M16: the survey page and its answer (an invite token or the survey's public key).
        'GET /v1/public/surveys/:token',
        'POST /v1/public/surveys/:token/answer',
        // M17-04: the MCP endpoint (a person's assistant token is the key; GET only says 405).
        'GET /v1/mcp',
        'POST /v1/mcp',
        // M21-01: the Events API (a source's write key is the key; OPTIONS answers browsers' CORS).
        'OPTIONS /v1/public/cdp/events',
        'OPTIONS /v1/public/cdp/batch',
        'POST /v1/public/cdp/events',
        'POST /v1/public/cdp/batch',
        // M20-04: the SDK's app push token and opened report (write key).
        'OPTIONS /v1/public/cdp/push-token',
        'OPTIONS /v1/public/cdp/push-opened',
        'POST /v1/public/cdp/push-token',
        'POST /v1/public/cdp/push-opened',
        // M20-06: the SDK's in-app messages and their shown / clicked / dismissed reports (write key).
        'OPTIONS /v1/public/cdp/in-app',
        'OPTIONS /v1/public/cdp/in-app-event',
        'POST /v1/public/cdp/in-app',
        'POST /v1/public/cdp/in-app-event',
        // M26: the SDK's personalisation calls (the brand's write key; public keys only for their own visitor).
        'OPTIONS /v1/public/cdp/block',
        'OPTIONS /v1/public/cdp/offer',
        'OPTIONS /v1/public/cdp/recommendations',
        'OPTIONS /v1/public/cdp/personalise',
        'OPTIONS /v1/public/cdp/discount',
        'POST /v1/public/cdp/block',
        'POST /v1/public/cdp/offer',
        'POST /v1/public/cdp/recommendations',
        'POST /v1/public/cdp/personalise',
        'POST /v1/public/cdp/discount',
        // M22-01: provider webhooks, signed by the provider (its own HMAC scheme), not a session.
        'POST /v1/public/connector-webhooks/:connectionId',
        // M22-09: the public API v1: an API key in the Authorization header, checked per call.
        'GET /v1/open/contacts',
        'PUT /v1/open/contacts',
        'GET /v1/open/contacts/:id',
        'POST /v1/open/contacts/:id/events',
        'GET /v1/open/segments',
        'GET /v1/open/campaigns',
        'POST /v1/open/graphql',
        'GET /v1/open/graphql/schema',
      ].sort());
    });

    it('every protected endpoint refuses each role without its permission (403), and lets the others through', async () => {
      const protectedRoutes = routesOf(app).filter((route) => route.permission);
      const roles = Object.keys(as) as RoleKey[];
      const checked: string[] = [];
      for (const route of protectedRoutes) {
        for (const role of roles) {
          const response = await call(as[role], route);
          const label = `${role} ${route.method} ${route.path} (${route.permission})`;
          if (roleHas(role, route.permission!)) {
            expect(response.status, label).not.toBe(403);
          } else {
            expect(response.status, label).toBe(403);
            expect(response.body.error.code, label).toBe('forbidden');
            checked.push(label);
          }
        }
      }
      expect(checked.length).toBeGreaterThan(20);
    }, 240_000); // Calls every protected route as every role: grows with each module.

    it('the session tells the web app what the person may do', async () => {
      const viewer = await as.viewer.get('/v1/session').expect(200);
      expect(viewer.body).toMatchObject({ role: 'viewer', brandIds: null });
      expect(viewer.body.permissions).toContain('analytics:view');
      expect(viewer.body.permissions).not.toContain('contacts:view');
      const owner = await as.owner.get('/v1/session').expect(200);
      expect(owner.body.permissions).toEqual(PERMISSIONS);
      const agency = await as.agency.get('/v1/session').expect(200);
      expect(agency.body).toMatchObject({ role: 'agency', brandIds: [brands['Lotus Home']] });
      expect(agency.body.permissions).not.toContain('contacts:export');
    });
  });

  describe('Agency works on assigned brands only', () => {
    it('sees only its brands; another brand is "not found"; cannot see people or change brands', async () => {
      const list = await as.agency.get('/v1/brands').expect(200);
      expect(list.body.items.map((brand: { name: string }) => brand.name)).toEqual(['Lotus Home']);
      await as.agency.get(`/v1/brands/${brands['Lotus Home']}`).expect(200);
      await as.agency.get(`/v1/brands/${brands['Lotus Kids']}`).expect(404);
      await as.agency.get('/v1/members').expect(403);
      await as.agency.post('/v1/brands').send({ name: 'Agency brand' }).expect(403);
      // Everyone else sees every brand.
      const marketer = await as.marketer.get('/v1/brands').expect(200);
      // Compare with all the company's brands now (archived ones are listed too) (other test files may add brands of their own).
      const active = (await asAdmin((client) => client.query<{ name: string }>(`SELECT name FROM tenant.brands WHERE tenant_id = $1 ORDER BY name`, [LOTUS_ID]))).rows.map((row) => row.name);
      expect(active).toEqual(expect.arrayContaining(['Lotus Home', 'Lotus Kids']));
      expect(marketer.body.items.map((brand: { name: string }) => brand.name).sort()).toEqual([...active].sort());
    });

    it('in its other company it sees that company’s assigned brand', async () => {
      await as.agency.put('/v1/session/company').send({ companyId: DESERT_BLOOM_ID }).expect(200);
      const list = await as.agency.get('/v1/brands').expect(200);
      expect(list.body.items.map((brand: { name: string }) => brand.name)).toEqual(['Desert Bloom']);
      await as.agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    });

    it('an Owner assigns brands; changes take effect on the next request', async () => {
      const agencyId = ids[AGENCY]!;
      const both = await as.owner.patch(`/v1/members/${agencyId}`).send({ role: 'agency', brandIds: [brands['Lotus Home'], brands['Lotus Kids']] }).expect(200);
      expect(both.body.brandIds.sort()).toEqual([brands['Lotus Home'], brands['Lotus Kids']].sort());
      expect((await as.agency.get('/v1/brands').expect(200)).body.items).toHaveLength(2);

      const none = await as.owner.patch(`/v1/members/${agencyId}`).send({ role: 'agency', brandIds: [] }).expect(400);
      expect(none.body.error.fields[0]).toMatchObject({ field: 'brandIds', code: 'brands_required' });
      // Another company's brand is not a choice.
      const foreign = await as.owner.patch(`/v1/members/${agencyId}`).send({ role: 'agency', brandIds: [brands['Desert Bloom']] }).expect(400);
      expect(foreign.body.error.fields[0].code).toBe('invalid_choice');

      await as.owner.patch(`/v1/members/${agencyId}`).send({ role: 'agency', brandIds: [brands['Lotus Home']] }).expect(200);
      expect((await as.agency.get('/v1/brands').expect(200)).body.items).toHaveLength(1);
    });

    it('the database itself refuses assigning another company’s brand', async () => {
      const refused = await asAdmin(async (admin) => {
        await admin.query('BEGIN');
        try {
          await admin.query(`SELECT set_config('app.tenant_id', $1, true)`, [LOTUS_ID]);
          await admin.query('INSERT INTO identity.membership_brands (user_id, brand_id) VALUES ($1, $2)', [ids[AGENCY], brands['Desert Bloom']]);
          return null;
        } catch (error) {
          return (error as { code?: string }).code;
        } finally {
          await admin.query('ROLLBACK');
        }
      });
      // 23503: foreign key violation (the brand is not one of Lotus Retail's).
      expect(refused).toBe('23503');
    });

    it('an Agency invitation names the brands; accepting assigns them', async () => {
      const email = 'new.agency@example.test';
      const missing = await as.owner.post('/v1/invitations').send({ email, role: 'agency' }).expect(400);
      expect(missing.body.error.fields[0].code).toBe('brands_required');
      const invited = await as.owner.post('/v1/invitations').send({ email, role: 'agency', brandIds: [brands['Lotus Kids']] }).expect(201);
      expect(invited.body.brandIds).toEqual([brands['Lotus Kids']]);
      await request(app.getHttpServer())
        .post('/v1/invitation/accept')
        .set('Origin', ORIGIN)
        .send({ token: mailer.tokenFor(email), name: 'New Agency', password: 'A-good-password-1' })
        .expect(200);
      const agency = await signedIn(app, mailer, email, 'A-good-password-1');
      const list = await agency.get('/v1/brands').expect(200);
      expect(list.body.items.map((brand: { name: string }) => brand.name)).toEqual(['Lotus Kids']);
    });
  });

  describe('changing and removing members', () => {
    it('nobody changes their own role or removes themselves', async () => {
      const own = await as.owner.patch(`/v1/members/${ids[LOTUS_OWNER]}`).send({ role: 'viewer' }).expect(409);
      expect(own.body.error.code).toBe('own_role');
      const remove = await as.owner.delete(`/v1/members/${ids[LOTUS_OWNER]}`).expect(409);
      expect(remove.body.error.code).toBe('own_membership');
    });

    it('the last owner is never demoted or removed', async () => {
      const service = app.get(InvitationsService);
      // Another owner's view (the API never lets a non-owner get this far): Priya is the only owner.
      const other = { tenantId: LOTUS_ID, role: 'owner' as const, userId: ids[LOTUS_MANAGER]!, userName: 'x', permissions: PERMISSIONS, brandIds: null };
      await expect(service.changeMember(other, ids[LOTUS_OWNER]!, 'viewer', undefined)).rejects.toMatchObject({ status: 409, code: 'last_owner' });
      await expect(service.removeMember(other, ids[LOTUS_OWNER]!)).rejects.toMatchObject({ status: 409, code: 'last_owner' });
    });

    it('with two owners one can demote the other; a marketing manager cannot change roles', async () => {
      await as.marketing_manager.patch(`/v1/members/${ids[LOTUS_VIEWER]}`).send({ role: 'marketer' }).expect(403);
      const promoted = await as.owner.patch(`/v1/members/${ids[LOTUS_MANAGER]}`).send({ role: 'owner' }).expect(200);
      expect(promoted.body).toMatchObject({ role: 'owner', brandIds: [] });
      // Kavya is an owner now (on her next request) and demotes Priya, then Priya is put back.
      await as.marketing_manager.patch(`/v1/members/${ids[LOTUS_OWNER]}`).send({ role: 'marketing_manager' }).expect(200);
      await as.owner.get('/v1/invitations').expect(200);
      await as.owner.patch(`/v1/members/${ids[LOTUS_MANAGER]}`).send({ role: 'viewer' }).expect(403);
      await as.marketing_manager.patch(`/v1/members/${ids[LOTUS_OWNER]}`).send({ role: 'owner' }).expect(200);
      await as.owner.patch(`/v1/members/${ids[LOTUS_MANAGER]}`).send({ role: 'marketing_manager' }).expect(200);
    });

    it('checks the role; a member of another company is "not found"', async () => {
      const bad = await as.owner.patch(`/v1/members/${ids[LOTUS_VIEWER]}`).send({ role: 'boss' }).expect(400);
      expect(bad.body.error.fields[0]).toMatchObject({ field: 'role', code: 'invalid_choice' });
      await as.owner.patch(`/v1/members/${ids[DESERT_OWNER]}`).send({ role: 'viewer' }).expect(404);
      await as.owner.delete(`/v1/members/${ids[DESERT_OWNER]}`).expect(404);
      await desertOwner.get('/v1/company').expect(200);
    });

    it('a removed member loses the company at once', async () => {
      const email = 'leaving@lotusretail.test';
      await as.owner.post('/v1/invitations').send({ email, role: 'viewer' }).expect(201);
      await request(app.getHttpServer())
        .post('/v1/invitation/accept')
        .set('Origin', ORIGIN)
        .send({ token: mailer.tokenFor(email), name: 'Leaving Soon', password: 'A-good-password-1' })
        .expect(200);
      const leaving = await signedIn(app, mailer, email, 'A-good-password-1');
      await leaving.get('/v1/company').expect(200);
      const userId = (await as.owner.get('/v1/members').expect(200)).body.items.find((member: { email: string }) => member.email === email).userId;
      await as.owner.delete(`/v1/members/${userId}`).expect(204);
      const after = await leaving.get('/v1/company').expect(403);
      expect(after.body.error.code).toBe('no_company');
      const members = await as.owner.get('/v1/members').expect(200);
      expect(members.body.items.map((member: { email: string }) => member.email)).not.toContain(email);
    });
  });

  describe('inviting owners', () => {
    it('a marketing manager invites people, but only an owner invites an owner', async () => {
      const refused = await as.marketing_manager.post('/v1/invitations').send({ email: 'boss@lotusretail.test', role: 'owner' }).expect(403);
      expect(refused.body.error.code).toBe('owner_invite_only');
      const invited = await as.marketing_manager.post('/v1/invitations').send({ email: 'helper@lotusretail.test', role: 'marketer' }).expect(201);
      await as.marketing_manager.delete(`/v1/invitations/${invited.body.id}`).expect(204);
      const owner = await as.owner.post('/v1/invitations').send({ email: 'co-owner@lotusretail.test', role: 'owner' }).expect(201);
      // Resending an owner invitation hands out the role again: owners only.
      const resend = await as.marketing_manager.post(`/v1/invitations/${owner.body.id}/resend`).expect(403);
      expect(resend.body.error.code).toBe('owner_invite_only');
      // …and cancelling it too.
      const cancel = await as.marketing_manager.delete(`/v1/invitations/${owner.body.id}`).expect(403);
      expect(cancel.body.error.code).toBe('owner_invite_only');
      await as.owner.delete(`/v1/invitations/${owner.body.id}`).expect(204);
    });
  });

  describe('approval limits (R-ROLE-2)', () => {
    // Put Lotus's limits back even when a check below fails, so later files (campaigns: "budget over
    // the rule…") never start with changed limits.
    afterAll(async () => {
      await as.owner.put('/v1/roles/marketer/limits').send({ maxAudience: 5000, maxSpend: '10000' });
      await as.owner.put('/v1/roles/marketing_manager/limits').send({ maxAudience: 50000, maxSpend: '100000' });
    });

    it('defaults per role in the company currency; the matrix comes with them', async () => {
      const response = await as.viewer.get('/v1/roles').expect(200);
      expect(response.body.permissions).toEqual(PERMISSIONS);
      const byRole = Object.fromEntries(response.body.items.map((item: { key: string; limits: unknown }) => [item.key, item.limits]));
      expect(byRole.owner).toEqual({ role: 'owner', maxAudience: null, maxSpend: null, currency: 'INR', editable: false, isDefault: true });
      expect(byRole.marketing_manager).toMatchObject({ maxAudience: 50000, maxSpend: '100000', currency: 'INR', editable: true });
      expect(byRole.marketer).toMatchObject({ maxAudience: 5000, maxSpend: '10000' });
      for (const role of ['viewer', 'agency', 'ai_agent']) expect(byRole[role]).toMatchObject({ maxAudience: 0, maxSpend: '0' });
      const desert = await desertOwner.get('/v1/roles').expect(200);
      expect(desert.body.items.find((item: { key: string }) => item.key === 'marketer').limits).toMatchObject({ maxSpend: '500', currency: 'AED' });
    });

    it('only an owner edits limits; values are checked; the owner row is fixed', async () => {
      await as.marketing_manager.put('/v1/roles/marketer/limits').send({ maxAudience: 1, maxSpend: '1' }).expect(403);
      const bad = await as.owner.put('/v1/roles/marketer/limits').send({ maxAudience: -1, maxSpend: 12.5 }).expect(400);
      expect(bad.body.error.fields.map((field: { field: string }) => field.field)).toEqual(['maxAudience', 'maxSpend']);
      await as.owner.put('/v1/roles/owner/limits').send({ maxAudience: 1, maxSpend: '1' }).expect(404);
      await as.owner.put('/v1/roles/boss/limits').send({ maxAudience: 1, maxSpend: '1' }).expect(404);

      const saved = await as.owner.put('/v1/roles/marketer/limits').send({ maxAudience: 8000, maxSpend: '25000.50' }).expect(200);
      expect(saved.body.items.find((item: { key: string }) => item.key === 'marketer').limits).toMatchObject({ maxAudience: 8000, maxSpend: '25000.5', isDefault: false });
      // Other test files sign up new companies (each with its own limits): only Lotus's row counts.
      const stored = await asAdmin((admin) => admin.query(`SELECT max_spend::text AS spend FROM identity.approval_limits WHERE role = 'marketer' AND tenant_id = $1`, [LOTUS_ID]));
      expect(stored.rows).toEqual([{ spend: '25000.5000' }]);

      const limits = app.get(ApprovalLimitsService);
      expect(await limits.needsApproval({ tenantId: LOTUS_ID, role: 'marketer' }, { audienceSize: 8000, spend: '25000.50' })).toMatchObject({ needed: false });
      expect(await limits.needsApproval({ tenantId: LOTUS_ID, role: 'marketer' }, { audienceSize: 8001, spend: '25000.51' })).toMatchObject({
        needed: true,
        reasons: ['audience_over_limit', 'spend_over_limit'],
      });
      expect((await limits.needsApproval({ tenantId: LOTUS_ID, role: 'owner' }, { audienceSize: 10 ** 7, spend: '99999999' })).needed).toBe(false);
      expect((await limits.needsApproval({ tenantId: LOTUS_ID, role: 'agency' }, { audienceSize: 1 })).needed).toBe(true);
      expect((await limits.needsApproval({ tenantId: LOTUS_ID, role: 'ai_agent' }, { spend: '0.01' })).needed).toBe(true);
      // Spend in another currency than the company's is refused, never converted.
      await expect(limits.needsApproval({ tenantId: LOTUS_ID, role: 'marketer' }, { spend: '1', currency: 'AED' })).rejects.toMatchObject({
        status: 400,
        fields: [{ field: 'currency', code: 'currency_mismatch' }],
      });

      // "No limit" is empty.
      const unlimited = await as.owner.put('/v1/roles/marketing_manager/limits').send({ maxAudience: null, maxSpend: null }).expect(200);
      expect(unlimited.body.items.find((item: { key: string }) => item.key === 'marketing_manager').limits).toMatchObject({ maxAudience: null, maxSpend: null });

      // Company isolation: Desert Bloom keeps its defaults.
      const desert = await desertOwner.get('/v1/roles').expect(200);
      expect(desert.body.items.find((item: { key: string }) => item.key === 'marketer').limits).toMatchObject({ maxAudience: 5000, maxSpend: '500', isDefault: true });
      expect((await limits.needsApproval({ tenantId: DESERT_BLOOM_ID, role: 'marketer' }, { audienceSize: 8000 })).needed).toBe(true);

      await as.owner.put('/v1/roles/marketer/limits').send({ maxAudience: 5000, maxSpend: '10000' }).expect(200);
      await as.owner.put('/v1/roles/marketing_manager/limits').send({ maxAudience: 50000, maxSpend: '100000' }).expect(200);
    });
  });
});
