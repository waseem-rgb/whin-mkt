import { Global, Module } from '@nestjs/common';
import { BackgroundLoopsService } from './background-loops.service.js';
import { JobsService } from './jobs.service.js';

/** M19-01: the background-loop runner (one per process); M19-02: the durable job queue. */
@Global()
@Module({ providers: [BackgroundLoopsService, JobsService], exports: [BackgroundLoopsService, JobsService] })
export class BackgroundModule {}
