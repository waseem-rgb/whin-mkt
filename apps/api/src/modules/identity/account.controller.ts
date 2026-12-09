import { Body, Controller, Get, HttpCode, Inject, Post, Put, Req, Res } from '@nestjs/common';
import { fromNodeHeaders } from 'better-auth/node';
import type { Request, Response } from 'express';
import { APP_CONFIG } from '../../config.module.js';
import type { AppConfig } from '../../config.js';
import { Database } from '../../database/database.js';
import { ApiError } from '../../errors/api-error.js';
import { languageFrom } from '../../errors/messages.js';
import { CountryPacksService } from '../country-packs/country-packs.service.js';
import { bodyOf } from '../tenant/company-input.js';
import { AccountService } from './account.service.js';
import { AUTH, type Auth, emailOf } from './auth.js';
import { CLIENT_IP_HEADER } from './client-ip.js';
import { checkLimits, type Limit } from './request-limits.js';
import { randomUUID } from 'node:crypto';
import { signUpState } from '../platform/site-settings.js';
import { CurrentAuth, Public, type RequestAuth, SignedInOnly } from './session-context.js';

const MINUTE = 60;
/** Sign-up starts per visitor address per hour (hosted test site: public sign-up). */
const SIGN_UP_PER_ADDRESS = 10;
const HOUR = 60 * MINUTE;

/** Per address: behind the web proxy every visitor shares one (client-ip.ts), so a ceiling. */
function perAddress(request: Request, name: string, max = 30): Limit {
  const address = request.headers[CLIENT_IP_HEADER];
  return { key: `${name}:ip:${typeof address === 'string' ? address : 'unknown'}`, max, seconds: 15 * MINUTE };
}

/**
 * M00-11: company sign-up (when SIGNUP_ENABLED), forgot / reset password, change password. All
 * writes pass the same-origin guard like every other /v1 change; attempts are limited per address
 * and per email.
 */
@Controller()
export class AccountController {
  constructor(
    @Inject(AccountService) private readonly accounts: AccountService,
    @Inject(CountryPacksService) private readonly packs: CountryPacksService,
    @Inject(Database) private readonly database: Database,
    @Inject(AUTH) private readonly auth: Auth,
    @Inject(APP_CONFIG) private readonly config: AppConfig,
  ) {}

  /** SIGNUP_ENABLED, or the platform admin's switch when set (hosted test site). Off: 404 sign_up_closed. */
  private async signUpOn(): Promise<void> {
    if (!(await signUpState(this.database.pool, this.config)).open) throw new ApiError(404, 'sign_up_closed');
  }

  /** Whether companies may sign up now (the sign-up page says so when they may not). */
  @Public()
  @Get('sign-up/status')
  async signUpStatus(): Promise<{ open: boolean; pilotMode: boolean }> {
    return { open: (await signUpState(this.database.pool, this.config)).open, pilotMode: this.config.pilotMode };
  }

  /** Whether sign-up is open, and the countries a company can be in. Off: 404. */
  @Public()
  @Get('sign-up')
  async signUpOptions(): Promise<{ countries: { code: string; name: Record<string, string> }[] }> {
    await this.signUpOn();
    return { countries: this.packs.list().map(({ code, name }) => ({ code, name })) };
  }

  @Public()
  @Post('sign-up')
  @HttpCode(202)
  async startSignUp(@Body() body: unknown, @Req() request: Request): Promise<{ signUpId: string }> {
    await this.signUpOn();
    const email = emailOf(body);
    // Per visitor address (the real one behind the hosting proxy with TRUST_PROXY_CLIENT_IP=on):
    // 10 sign-up starts an hour; per email 5 an hour.
    await checkLimits(this.database.pool, [
      { ...perAddress(request, 'sign-up', SIGN_UP_PER_ADDRESS), seconds: HOUR },
      ...(email ? [{ key: `sign-up:email:${email}`, max: 5, seconds: HOUR }] : []),
    ]);
    const input = bodyOf(body);
    // The honeypot: a field people never see (the form hides it). A bot that fills it gets the
    // same answer as a person, but nothing is created and no email is sent.
    if (typeof input.website === 'string' && input.website.trim() !== '') return { signUpId: randomUUID() };
    delete input.website;
    return this.accounts.startSignUp(input, languageFrom(request.headers['accept-language']));
  }

  /** The right code creates the company and signs the new owner in (session cookie). */
  @Public()
  @Post('sign-up/confirm')
  @HttpCode(200)
  async confirmSignUp(@Body() body: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<{ companyId: string }> {
    await this.signUpOn();
    await checkLimits(this.database.pool, [perAddress(request, 'sign-up-confirm')]);
    const created = await this.accounts.confirmSignUp(bodyOf(body));
    // The endpoint reads its body itself (no schema library here), so its input type is widened.
    const startSession = this.auth.api.startSignedUpSession as unknown as (input: {
      body: { userId: string; tenantId: string };
      headers: Headers;
      returnHeaders: true;
    }) => Promise<{ headers: Headers }>;
    const { headers } = await startSession({
      body: { userId: created.userId, tenantId: created.tenantId },
      headers: fromNodeHeaders(request.headers),
      returnHeaders: true,
    });
    response.append('Set-Cookie', headers.getSetCookie());
    return { companyId: created.tenantId };
  }

  /** Always the same answer, whether or not the email has an account. */
  @Public()
  @Post('password/forgot')
  @HttpCode(202)
  async forgotPassword(@Body() body: unknown, @Req() request: Request): Promise<Record<string, never>> {
    const email = emailOf(body);
    await checkLimits(this.database.pool, [
      perAddress(request, 'password-forgot'),
      ...(email ? [{ key: `password-forgot:email:${email}`, max: 3, seconds: HOUR }] : []),
    ]);
    await this.accounts.requestReset(bodyOf(body));
    return {};
  }

  @Public()
  @Post('password/reset')
  @HttpCode(200)
  async resetPassword(@Body() body: unknown, @Req() request: Request): Promise<Record<string, never>> {
    await checkLimits(this.database.pool, [perAddress(request, 'password-reset')]);
    await this.accounts.resetPassword(bodyOf(body));
    return {};
  }

  /** The person's own password (current one required); this session stays signed in. */
  @Put('me/password')
  @SignedInOnly()
  async changePassword(@CurrentAuth() auth: RequestAuth, @Body() body: unknown): Promise<Record<string, never>> {
    await checkLimits(this.database.pool, [{ key: `password-change:user:${auth.user.id}`, max: 10, seconds: 15 * MINUTE }]);
    await this.accounts.changePassword(auth.user, auth.sessionId, bodyOf(body));
    return {};
  }
}
