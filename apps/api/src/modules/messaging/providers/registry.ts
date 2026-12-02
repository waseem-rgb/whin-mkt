// M07-09: every WhatsApp and SMS adapter, by channel and provider.
import { metaCloudAdapter } from './meta-cloud.js';
import { mockSmsAdapter, mockWhatsAppAdapter } from './mock.js';
import { twilioSmsAdapter } from './twilio.js';
import type { MessagingAdapter, MessagingChannel, MessagingProvider, SmsAdapter, WhatsAppAdapter } from './types.js';

export const WHATSAPP_ADAPTERS: Partial<Record<MessagingProvider, WhatsAppAdapter>> = { mock: mockWhatsAppAdapter, meta_cloud: metaCloudAdapter };
export const SMS_ADAPTERS: Partial<Record<MessagingProvider, SmsAdapter>> = { mock: mockSmsAdapter, twilio: twilioSmsAdapter };

export function adapterFor(channel: MessagingChannel, provider: MessagingProvider): MessagingAdapter {
  const adapter = channel === 'whatsapp' ? WHATSAPP_ADAPTERS[provider] : SMS_ADAPTERS[provider];
  if (!adapter) throw new Error(`No ${channel} adapter for ${provider}`);
  return adapter;
}

/** Every adapter (the contract suite runs against each). */
export const ALL_ADAPTERS: MessagingAdapter[] = [...Object.values(WHATSAPP_ADAPTERS), ...Object.values(SMS_ADAPTERS)];
