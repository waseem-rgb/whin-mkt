// WHIN-MKT's own AI mark replaces Finance's generic sparkle everywhere the "ai" icon is used.
import { render } from '@testing-library/react';
import { Sparkles } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { Icon, ICONS } from '../icons';
import { WhinAiMark } from './icons';

describe('WHIN-MKT AI mark', () => {
  it('is the "ai" icon (not the sparkle) and not the assistant mark', () => {
    expect(ICONS.ai).toBe(WhinAiMark);
    expect(ICONS.ai).not.toBe(Sparkles);
    expect(ICONS.ai).not.toBe(ICONS.assistant);
  });

  it('draws the cell, the rising line and the spark with the set’s stroke', () => {
    const { container } = render(<Icon name="ai" size={16} />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg.querySelectorAll('path')).toHaveLength(2);
    expect(svg.querySelectorAll('circle')).toHaveLength(1);
  });
});
