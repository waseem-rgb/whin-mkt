// M02-01: the providers this process uses, in order (AI_PROVIDER first, then AI_FALLBACKS), chosen
// from the environment. In a holder so a test can swap them (a scripted fake, a failing one).
import { Inject, Injectable } from '@nestjs/common';
import { AI_CONFIG, type AiConfig, type AiProviderName } from './ai-config.js';
import { type AiProvider, AnthropicProvider, CerebrasProvider, FakeAiProvider, OffAiProvider } from './providers.js';

export function providerOf(name: AiProviderName, config: AiConfig): AiProvider {
  switch (name) {
    case 'fake':
      return new FakeAiProvider();
    case 'cerebras':
      return config.cerebrasKey ? new CerebrasProvider(config.cerebrasKey, config.cerebrasModel) : new OffAiProvider();
    case 'anthropic':
      return config.anthropicKey ? new AnthropicProvider(config.anthropicKey, config.anthropicModel) : new OffAiProvider();
    default:
      return new OffAiProvider();
  }
}

@Injectable()
export class AiProviderHolder {
  private providers: AiProvider[];

  constructor(@Inject(AI_CONFIG) config: AiConfig) {
    this.providers = config.provider === 'off' ? [new OffAiProvider()] : [config.provider, ...config.fallbacks].map((name) => providerOf(name, config));
  }

  /** The providers to try, in order. */
  chain(): AiProvider[] {
    return this.providers;
  }

  primary(): AiProvider {
    return this.providers[0]!;
  }

  /** Tests only: use these providers from now on. */
  use(...providers: AiProvider[]): void {
    this.providers = providers.length ? providers : [new OffAiProvider()];
  }
}
