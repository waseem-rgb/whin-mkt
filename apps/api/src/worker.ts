import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { loadConfig } from './config.js';

// M19-01: the worker process. Runs the background loops (sends, journeys, checks…) and no web routes.
// The live site runs the API with PROCESS_ROLE=api and one or more of these with PROCESS_ROLE=worker;
// local development keeps everything in the API process (PROCESS_ROLE unset = all).
const rootEnvFile = new URL('../../../.env', import.meta.url);
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);
process.env.PROCESS_ROLE ||= 'worker';

loadConfig();

const app = await NestFactory.createApplicationContext(AppModule);
// SIGTERM / SIGINT: stop starting runs and let the runs in progress finish (BackgroundLoopsService).
app.enableShutdownHooks();
await app.init();
console.log(`WHIN-MKT worker started (role ${process.env.PROCESS_ROLE})`);
