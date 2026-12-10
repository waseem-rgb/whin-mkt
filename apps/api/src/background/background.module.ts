import { Global, Module } from '@nestjs/common';
import { BackgroundLoopsService } from './background-loops.service.js';

/** M19-01: the background-loop runner (one per process). */
@Global()
@Module({ providers: [BackgroundLoopsService], exports: [BackgroundLoopsService] })
export class BackgroundModule {}
