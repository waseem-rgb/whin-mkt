import { Inject, Module, type OnApplicationShutdown } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import pg from 'pg';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { asUser, AuditService, SYSTEM } from '../audit/audit.service.js';
import { CountryPacksModule } from '../country-packs/country-packs.module.js';
import { TenantModule } from '../tenant/tenant.module.js';
import { AccountController } from './account.controller.js';
import { AccountService } from './account.service.js';
import { ApprovalLimitsService } from './approval-limits.service.js';
import { AUTH, createAuth, type SecurityEvent } from './auth.js';
import { CompanyUsersController } from './company-users.controller.js';
import { InvitationsService } from './invitations.service.js';
import { IDENTITY_MAILER, MAILER, type Mailer, ResendMailer, SmtpMailer } from './mailer.js';
import { MembershipsService } from './memberships.service.js';
import { RolesController } from './roles.controller.js';
import { SessionController } from './session.controller.js';
import { SessionGuard } from './session.guard.js';

const AUTH_POOL = Symbol('AuthPool');

/**
 * Sign-in, sessions, people and invitations (M00-04); roles, permissions and approval limits (M00-05). The session guard runs before every
 * endpoint of the app; endpoints that work signed out are marked @Public().
 */
@Module({
  // M00-11: CountryPacksModule gives a new company its defaults.
  imports: [TenantModule, CountryPacksModule],
  controllers: [SessionController, CompanyUsersController, RolesController, AccountController],
  providers: [
    // M00-11: company sign-up, forgot / reset / change password.
    AccountService,
    MembershipsService,
    InvitationsService,
    // M00-05: approval limits; other modules ask limits.needsApproval(user, { audienceSize, spend }).
    ApprovalLimitsService,
    { provide: APP_GUARD, useClass: SessionGuard },
    {
      // The sign-in library's connections: the API's login, inside the identity schema.
      provide: AUTH_POOL,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig) => {
        const pool = new pg.Pool({ connectionString: config.databaseAppUrl, options: '-c search_path=identity', max: 5 });
        pool.on('error', () => {});
        return pool;
      },
    },
    {
      provide: MAILER,
      inject: [APP_CONFIG],
      useFactory: (config: AppConfig): Mailer => new SmtpMailer(config.smtpUrl, config.mailFrom),
    },
    {
      // Identity emails (codes, reset, invitations, account emails): IDENTITY_EMAIL_PROVIDER.
      provide: IDENTITY_MAILER,
      inject: [APP_CONFIG, MAILER],
      useFactory: (config: AppConfig, mailer: Mailer): Mailer =>
        config.identityEmail.provider === 'resend' ? new ResendMailer(config.identityEmail.apiKey, config.identityEmail.from) : mailer,
    },
    {
      provide: AUTH,
      inject: [AUTH_POOL, IDENTITY_MAILER, APP_CONFIG, AuditService],
      useFactory: (pool: pg.Pool, mailer: Mailer, config: AppConfig, audit: AuditService) =>
        createAuth({
          pool,
          mailer,
          webOrigin: config.webOrigin,
          secret: config.authSecret,
          cookiePrefix: config.sessionCookiePrefix,
          platformAdminEmails: config.platformAdminEmails,
          // M00-09: sign-ins, failed sign-ins and sign-outs go to the log of each of the person's
          // companies, after the answer. A failed attempt is made by someone unknown (the system
          // records it); the person whose account was tried is the record, never the actor.
          onSecurityEvent: (event: SecurityEvent, findPerson) =>
            audit.later(async () => {
              const person = await findPerson();
              if (!person) return;
              await audit.recordForPerson(person.id, {
                action: event.kind,
                record: { type: 'user', id: person.id, label: person.name },
                after: event.step ? { step: event.step } : null,
                actor: event.kind === 'sign_in_failed' ? SYSTEM : asUser(person),
              });
            }),
        }),
    },
  ],
  exports: [AUTH, MAILER, IDENTITY_MAILER, ApprovalLimitsService],
})
export class IdentityModule implements OnApplicationShutdown {
  constructor(@Inject(AUTH_POOL) private readonly pool: pg.Pool) {}

  async onApplicationShutdown(): Promise<void> {
    await this.pool.end();
  }
}
