// Runs before each test file: points every database connection at the test database.
import { loadLocalEnv, testDatabaseUrls } from '../scripts/db-config.ts';

loadLocalEnv();
const { adminUrl, appUrl } = testDatabaseUrls();
process.env.DATABASE_URL = adminUrl;
process.env.DATABASE_APP_URL = appUrl;
process.env.NODE_ENV = 'test';
