// The API's settings, read once from the environment and checked before the server starts.
// Local development fills the environment from the repository's .env (see main.ts).

export type AppConfig = {
  /** development, test or production */
  nodeEnv: 'development' | 'test' | 'production';
  apiPort: number;
  /** 127.0.0.1 locally (only this Mac); a container sets API_HOST=0.0.0.0. */
  apiHost: string;
  /** The API's own login (whinmkt_app); migrations use DATABASE_URL instead. */
  databaseAppUrl: string;
};

export class ConfigError extends Error {
  override name = 'ConfigError';
}

/** Reads and checks the settings; throws a ConfigError naming every problem at once. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const problems: string[] = [];

  const nodeEnv = (env.NODE_ENV ?? 'development') as AppConfig['nodeEnv'];
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    problems.push(`NODE_ENV must be development, test or production (got "${nodeEnv}")`);
  }

  const apiPort = Number(env.API_PORT ?? 4200);
  if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) {
    problems.push(`API_PORT must be a port number (got "${env.API_PORT}")`);
  }

  const databaseAppUrl = env.DATABASE_APP_URL ?? '';
  if (!databaseAppUrl) problems.push('DATABASE_APP_URL is not set (copy .env.example to .env)');
  else if (!/^postgres(ql)?:\/\//.test(databaseAppUrl)) {
    problems.push('DATABASE_APP_URL must start with postgres://');
  }

  if (problems.length) throw new ConfigError(`Settings problem: ${problems.join('; ')}.`);
  const apiHost = env.API_HOST ?? '127.0.0.1';
  return { nodeEnv, apiPort, apiHost, databaseAppUrl };
}
