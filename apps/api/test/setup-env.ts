// Runs before each test file: points every database connection at the test database.
import { loadLocalEnv, testDatabaseUrls } from '../scripts/db-config.ts';

loadLocalEnv();
const { adminUrl, appUrl } = testDatabaseUrls();
process.env.DATABASE_URL = adminUrl;
process.env.DATABASE_APP_URL = appUrl;
process.env.NODE_ENV = 'test';
// M02-01: tests always use the fake AI provider (never a real model), with no residency override.
process.env.AI_PROVIDER = 'fake';
process.env.AI_FALLBACKS = '';
process.env.AI_RESIDENCY_DEV_ALLOW = 'off';
delete process.env.CEREBRAS_API_KEY;
delete process.env.ANTHROPIC_API_KEY;
// Identity emails never leave the test run: always the (recorded) SMTP mailer, never Resend.
process.env.IDENTITY_EMAIL_PROVIDER = 'smtp';
delete process.env.RESEND_API_KEY;
