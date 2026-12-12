import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { ContentModule } from '../content/content.module.js';
import { StudioController } from './studio.controller.js';
import { StudioPiecesService } from './studio-pieces.service.js';
import { StudioMediaService } from './studio-media.service.js';
import { StudioMemoryService } from './studio-memory.service.js';
import { StudioScoresService } from './studio-scores.service.js';
import { StudioA11yService } from './studio-a11y.service.js';
import { StudioKitsService } from './studio-kits.service.js';
import { StudioProductsService } from './studio-products.service.js';
import { StudioVideoService } from './studio-video.service.js';
import { StudioVariantsService } from './studio-variants.service.js';
import { StudioVoiceService } from './studio-voice.service.js';
import { StudioWriterService } from './studio-writer.service.js';

/**
 * M23 AI Content Studio 2: studio pieces written by the Content agent (M23-01) and, in the later
 * stories, product descriptions, images, video, voice-overs, channel variants, more languages, the
 * content memory, predicted scores, accessibility and the campaign kit.
 */
@Module({
  imports: [AiModule, AuditModule, ContentModule],
  controllers: [StudioController],
  providers: [StudioPiecesService, StudioWriterService, StudioProductsService, StudioMediaService, StudioVideoService, StudioVoiceService, StudioVariantsService, StudioMemoryService, StudioScoresService, StudioA11yService, StudioKitsService],
  exports: [StudioPiecesService, StudioWriterService, StudioMediaService, /* M29-10 */ StudioMemoryService],
})
export class StudioModule {}
