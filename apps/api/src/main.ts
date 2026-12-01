import 'reflect-metadata';
import { existsSync } from 'node:fs';
import { NestFactory } from '@nestjs/core';
import { setUpApp } from './app-setup.js';
import { AppModule } from './app.module.js';
import { loadConfig } from './config.js';

// Local development reads settings from the repository's .env file.
const rootEnvFile = new URL('../../../.env', import.meta.url);
if (existsSync(rootEnvFile)) process.loadEnvFile(rootEnvFile);

// Fail fast, with every settings problem named, before anything starts.
const config = loadConfig();

const app = setUpApp(await NestFactory.create(AppModule, { bodyParser: false }));
await app.listen(config.apiPort, config.apiHost);
console.log(`WHIN-MKT API on http://localhost:${config.apiPort} (health: /health)`);
