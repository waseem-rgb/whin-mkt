// One-off: create the platform admin's account (hosted test site). A platform admin's email can
// never sign up through the app, so the account is made here, on the server.
//
//   pnpm --filter @whin-mkt/api platform:create-admin <email> [--name "Name"]
//   pnpm --filter @whin-mkt/api platform:create-admin <email> --reset-password
//   pnpm --filter @whin-mkt/api platform:create-admin <email> --reset-authenticator
//
// The password is typed (hidden, twice) or read from PLATFORM_ADMIN_PASSWORD. It is never printed
// and never stored anywhere but as its Argon2id hash. The email must be in PLATFORM_ADMIN_EMAILS.
// Uses DATABASE_URL (the migration login).
import pg from 'pg';
import { databaseUrls, loadLocalEnv } from './db-config.ts';
import { AdminCliError, adminEmailsFrom, createPlatformAdmin } from './platform-admin-core.ts';

function hiddenPrompt(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const input = process.stdin;
    if (!input.isTTY) {
      reject(new AdminCliError('No terminal to type the password in: set PLATFORM_ADMIN_PASSWORD for this one command instead.'));
      return;
    }
    process.stdout.write(question);
    input.setRawMode(true);
    input.resume();
    input.setEncoding('utf8');
    let typed = '';
    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (char === '\r' || char === '\n') {
          input.setRawMode(false);
          input.pause();
          input.off('data', onData);
          process.stdout.write('\n');
          resolve(typed);
          return;
        }
        if (char === '\u0003') {
          input.setRawMode(false);
          process.stdout.write('\n');
          process.exit(130);
        }
        if (char === '\u007f' || char === '\b') typed = typed.slice(0, -1);
        else typed += char;
      }
    };
    input.on('data', onData);
  });
}

async function readPassword(): Promise<string> {
  const fromEnv = process.env.PLATFORM_ADMIN_PASSWORD;
  if (fromEnv) return fromEnv;
  const first = await hiddenPrompt('New password (hidden): ');
  const second = await hiddenPrompt('Type it again: ');
  if (first !== second) throw new AdminCliError('The two passwords are different.');
  return first;
}

async function main(): Promise<void> {
  loadLocalEnv();
  const args = process.argv.slice(2);
  const email = args.find((arg) => !arg.startsWith('--') && args[args.indexOf(arg) - 1] !== '--name');
  const nameIndex = args.indexOf('--name');
  const name = nameIndex >= 0 ? args[nameIndex + 1] : undefined;
  const resetPassword = args.includes('--reset-password');
  const resetAuthenticator = args.includes('--reset-authenticator');
  if (!email) throw new AdminCliError('Usage: platform:create-admin <email> [--name "Name"] [--reset-password] [--reset-authenticator]');
  const adminEmails = adminEmailsFrom(process.env.PLATFORM_ADMIN_EMAILS);

  const client = new pg.Client({ connectionString: databaseUrls().adminUrl });
  await client.connect();
  try {
    const { rowCount } = await client.query('SELECT 1 FROM identity.users WHERE email = $1', [email.trim().toLowerCase()]);
    const needsPassword = !rowCount || resetPassword;
    const password = needsPassword ? await readPassword() : undefined;
    const result = await createPlatformAdmin(client, { email, adminEmails, password, name, resetPassword, resetAuthenticator });
    if (result.created) console.log(`Created the platform admin ${email.trim().toLowerCase()}. Sign in at /sign-in, then open /platform to set up the authenticator app.`);
    if (result.passwordReset) console.log('The password was changed; every session of this account was signed out.');
    if (result.authenticatorReset) console.log('The authenticator app was forgotten: it is set up again at the next /platform visit.');
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof AdminCliError ? error.message : `platform:create-admin failed: ${(error as Error).message}`);
  process.exit(1);
});
