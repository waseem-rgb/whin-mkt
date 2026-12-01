// @vitest-environment jsdom
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { readHealth, SystemStatus } from './system-status';

describe('skeleton system status (M00-02)', () => {
  it('shows each part with a handbook status chip', () => {
    const { container } = render(<SystemStatus api="ok" database="failed" />);
    expect(screen.getByRole('heading', { name: 'System status' })).toBeInTheDocument();
    const api = container.querySelector('[data-part="api"]') as HTMLElement;
    const database = container.querySelector('[data-part="database"]') as HTMLElement;
    expect(within(api).getByText('Running')).toHaveClass('chip', 'chip-success');
    expect(within(database).getByText('Failed')).toHaveClass('chip', 'chip-error');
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
