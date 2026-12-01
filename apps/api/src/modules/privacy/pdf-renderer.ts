import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { type Browser, chromium } from 'playwright-core';
import { ApiError } from '../../errors/api-error.js';

/**
 * M01-05: turns a finished HTML page into PDF bytes with headless Chromium, as WHIN-Finance does
 * (documents/pdf/pdf-renderer.ts): Chromium shapes Arabic and Hindi correctly. No script runs and
 * nothing is fetched from the network. One browser is started on first use and shared.
 */
@Injectable()
export class PdfRenderer implements OnModuleDestroy {
  private browser: Promise<Browser> | null = null;
  private readonly logger = new Logger('PdfRenderer');

  async htmlToPdf(html: string): Promise<Uint8Array> {
    let browser: Browser;
    try {
      browser = await this.started();
    } catch (error) {
      this.logger.error(`PDF printer could not start: ${(error as Error).message.split('\n')[0]}`);
      throw new ApiError(503, 'pdf_unavailable');
    }
    const context = await browser.newContext({ javaScriptEnabled: false });
    try {
      const page = await context.newPage();
      await page.route('**/*', (route) => (route.request().url().startsWith('data:') ? route.continue() : route.abort()));
      await page.setContent(html, { waitUntil: 'load' });
      return new Uint8Array(await page.pdf({ format: 'A4', printBackground: true, margin: { top: '16mm', bottom: '16mm', left: '14mm', right: '14mm' } }));
    } finally {
      await context.close();
    }
  }

  async onModuleDestroy(): Promise<void> {
    const browser = this.browser;
    this.browser = null;
    if (browser) await (await browser.catch(() => null))?.close();
  }

  private async started(): Promise<Browser> {
    const current = this.browser;
    if (current) {
      const browser = await current.catch(() => null);
      if (browser?.isConnected()) return browser;
      if (this.browser === current) this.browser = null;
    }
    this.browser ??= this.launch();
    return this.browser;
  }

  private launch(): Promise<Browser> {
    // A server may give a fixed path to Chromium (PDF_CHROMIUM_PATH); otherwise Playwright's.
    const launching = chromium.launch({ headless: true, executablePath: process.env.PDF_CHROMIUM_PATH || undefined });
    const forget = () => {
      if (this.browser === launching) this.browser = null;
    };
    launching.then((browser) => browser.on('disconnected', forget), forget);
    return launching;
  }
}
