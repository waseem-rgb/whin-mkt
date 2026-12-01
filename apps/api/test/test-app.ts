import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { setUpApp } from '../src/app-setup.js';
import { AppModule } from '../src/app.module.js';

/** The whole API, as main.ts builds it, on the test database. */
export async function createTestApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = setUpApp(moduleRef.createNestApplication({ logger: false }));
  await app.init();
  return app;
}
