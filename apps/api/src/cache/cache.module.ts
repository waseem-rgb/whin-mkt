import { Global, Module } from '@nestjs/common';
import { CacheService } from './cache.service.js';

/** M19-04: the shared cache (Redis when REDIS_URL is set; otherwise reads go to the database). */
@Global()
@Module({ providers: [CacheService], exports: [CacheService] })
export class CacheModule {}
