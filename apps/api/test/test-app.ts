import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import pg from 'pg';
import request from 'supertest';
import { setUpApp } from '../src/app-setup.js';
import { AppModule } from '../src/app.module.js';
import { loadConfig } from '../src/config.js';
import { type EmailMessage, MAILER, type Mailer } from '../src/modules/identity/mailer.js';
import { TEST_PASSWORD } from './sample-data.js';

/** Keeps every email in memory, so tests read sign-in codes and invitation links from it. */
export class RecordingMailer implements Mailer {
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }

  lastTo(email: string): EmailMessage | undefined {
    return this.sent.filter((message) => message.to === email).at(-1);
  }

  /** The 6-digit code in the last email to this address. */
  codeFor(email: string): string {
    const code = /\b(\d{6})\b/.exec(this.lastTo(email)?.text ?? '')?.[1];
    if (!code) throw new Error(`No sign-in code was sent to ${email}`);
    return code;
  }

  /** The invitation token in the last email to this address. */
  tokenFor(email: string): string {
    const token = /accept-invite\?token=([^\s"&]+)/.exec(this.lastTo(email)?.text ?? '')?.[1];
    if (!token) throw new Error(`No invitation was sent to ${email}`);
    return decodeURIComponent(token);
  }
}

/** The whole API, as main.ts builds it, on the test database, with emails kept in memory. */
export async function createTestApp(mailer: Mailer = new RecordingMailer()): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(MAILER)
    .useValue(mailer)
    .compile();
  const app = setUpApp(moduleRef.createNestApplication({ logger: false, bodyParser: false }));
  await app.init();
  return app;
}

/** Sign-in requests come from the web app's own origin (the library checks it). */
export const ORIGIN = loadConfig().webOrigin;

/** Attempt counters (per address, per email, per person's codes) start empty in each test. */
export async function resetSignInLimits(): Promise<void> {
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  try {
    await admin.query(`DELETE FROM identity.rate_limits; DELETE FROM identity.sign_in_failures;
      UPDATE identity.two_factors SET failed_verification_count = 0, locked_until = NULL`);
  } finally {
    await admin.end();
  }
}

/** Runs SQL as the database admin (to set up a case, e.g. make a code expire). */
export async function asAdmin<T>(work: (client: pg.Client) => Promise<T>): Promise<T> {
  const admin = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await admin.connect();
  try {
    return await work(admin);
  } finally {
    await admin.end();
  }
}

/** Email + password: the first step. The agent keeps the cookies. */
export function startSignIn(agent: request.Agent, email: string, password = TEST_PASSWORD) {
  return agent.post('/auth/sign-in/email').set('Origin', ORIGIN).send({ email, password });
}

export function sendCode(agent: request.Agent) {
  return agent.post('/auth/two-factor/send-otp').set('Origin', ORIGIN).send({});
}

export function enterCode(agent: request.Agent, code: string) {
  return agent.post('/auth/two-factor/verify-otp').set('Origin', ORIGIN).send({ code });
}

/** A browser signed in as this person (both steps done). */
export async function signedIn(app: INestApplication, mailer: RecordingMailer, email: string, password = TEST_PASSWORD) {
  const agent = request.agent(app.getHttpServer());
  const first = await startSignIn(agent, email, password);
  if (first.status !== 200 || !first.body.twoFactorRedirect) throw new Error(`Sign-in failed: ${first.status} ${JSON.stringify(first.body)}`);
  await sendCode(agent).expect(200);
  await enterCode(agent, mailer.codeFor(email)).expect(200);
  // Like a browser on the web app: every request names its origin (the same-origin guard).
  agent.set('Origin', ORIGIN);
  return agent;
}
