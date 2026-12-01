// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MESSAGES } from '@/i18n/catalogue';
import { translator } from '@/i18n/translate';
import { readHealth, SampleFigures, SystemStatus } from './system-status';

describe('skeleton system status (M00-02, M00-06)', () => {
  it('shows each part with a handbook status chip', () => {
    const { container } = render(<SystemStatus t={translator(MESSAGES.en)} api="ok" database="failed" />);
    expect(screen.getByRole('heading', { name: 'System status' })).toBeInTheDocument();
    const api = container.querySelector('[data-part="api"]') as HTMLElement;
    const database = container.querySelector('[data-part="database"]') as HTMLElement;
    expect(within(api).getByText('Running')).toHaveClass('chip', 'chip-success');
    expect(within(database).getByText('Failed')).toHaveClass('chip', 'chip-error');
  });

  it('speaks Arabic and Hindi', () => {
    const { unmount } = render(<SystemStatus t={translator(MESSAGES.ar)} api="ok" database="ok" />);
    expect(screen.getByRole('heading', { name: 'حالة النظام' })).toBeInTheDocument();
    expect(screen.getAllByText('قيد التشغيل')).toHaveLength(3);
    unmount();
    render(<SystemStatus t={translator(MESSAGES.hi)} api="failed" database="ok" />);
    expect(screen.getByRole('heading', { name: 'सिस्टम की स्थिति' })).toBeInTheDocument();
    expect(screen.getByText('विफल')).toBeInTheDocument();
  });

  it('writes the sample amount the Indian and the UAE way, with the currency code', () => {
    const { container } = render(<SampleFigures t={translator(MESSAGES.en)} />);
    expect(container.querySelector('[data-sample="IN"]')).toHaveTextContent('INR12,34,567.50');
    expect(container.querySelector('[data-sample="AE"]')).toHaveTextContent('AED1,234,567.50');
  });

  it('reads the API health check', async () => {
    const ok = async () => Response.json({ status: 'ok' });
    expect(await readHealth('http://api', ok as typeof fetch)).toEqual({ api: 'ok', database: 'ok' });

    const dbDown = async () => Response.json({ status: 'not_ready', failing: ['database'] }, { status: 503 });
    expect(await readHealth('http://api', dbDown as typeof fetch)).toEqual({ api: 'ok', database: 'failed' });

    const apiError = async () => new Response('oops', { status: 500 });
    expect(await readHealth('http://api', apiError as typeof fetch)).toEqual({ api: 'failed', database: 'failed' });

    const apiDown = async () => {
      throw new TypeError('fetch failed');
    };
    expect(await readHealth('http://api', apiDown as typeof fetch)).toEqual({ api: 'failed', database: 'failed' });
  });
});
