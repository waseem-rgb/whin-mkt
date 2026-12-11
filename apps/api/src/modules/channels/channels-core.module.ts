import { Global, Module } from '@nestjs/common';
import { LiveSendingService } from './live-sending.service.js';
import { SendingController } from './sending.controller.js';

/**
 * M20: what every channel's send path shares — the company's Live sending switch (M20-01). Global,
 * so email, messaging, push and the new channels ask it without importing each other.
 */
@Global()
@Module({ controllers: [SendingController], providers: [LiveSendingService], exports: [LiveSendingService] })
export class ChannelsCoreModule {}
