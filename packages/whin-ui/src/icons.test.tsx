import * as lucide from 'lucide-react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { DIRECTIONAL_ICONS, FINANCE_APP_ICONS, Icon, ICONS, type IconName } from './icons';

// Handbook chapter 7, "Interface icon registry (name → Lucide component)", word for word.
const HANDBOOK_REGISTRY =
  `menu Menu · search Search · inbox Inbox · bell Bell · home House · clock Clock3 · team Users ·
close X · star Star · recent History · signout LogOut · security ShieldCheck · next ChevronRight · prev ChevronLeft ·
help CircleHelp · app LayoutGrid · add Plus · edit Pencil · delete Trash2 · export Download · upload Upload ·
filter ListFilter · more Ellipsis · columns Columns3 · density Rows3 · submit Send · check Check · lock Lock ·
calendar CalendarDays · back ArrowLeft · up ChevronUp · down ChevronDown · sort ChevronsUpDown · success CircleCheck ·
warning TriangleAlert · error CircleX · info Info · neutral CircleDashed · save Save · cancel CircleMinus ·
undo Undo2 · refresh RefreshCw · view Eye · hide EyeOff · copy Copy · print Printer · external ExternalLink ·
forward ArrowRight · first ChevronFirst · last ChevronLast · alert CircleAlert · date CalendarCheck ·
time CalendarClock · mail Mail · phone Phone · location MapPin · building Building · person UserRound ·
document FileText · empty FolderOpen · offline WifiOff · drag GripVertical · announce Megaphone`
    .split('·')
    .map((pair) => pair.trim().split(/\s+/) as [IconName, keyof typeof lucide]);

describe('icon registry (handbook chapter 7)', () => {
  it('maps every handbook name to the handbook glyph', () => {
    expect(HANDBOOK_REGISTRY).toHaveLength(63);
    for (const [name, glyph] of HANDBOOK_REGISTRY) {
      expect(ICONS[name], name).toBe(lucide[glyph]);
    }
  });

  it('uses lucide-react 1.57.0, the version the handbook names', () => {
    const manifest = JSON.parse(readFileSync(join(import.meta.dirname, '../package.json'), 'utf8'));
    expect(manifest.dependencies['lucide-react']).toBe('1.57.0');
    const installed = JSON.parse(
      readFileSync(join(import.meta.dirname, '../node_modules/lucide-react/package.json'), 'utf8'),
    );
    expect(installed.version).toBe('1.57.0');
  });

  it('has an icon for every Finance app (ui-guidelines §3)', () => {
    for (const [app, { icon }] of Object.entries(FINANCE_APP_ICONS)) {
      expect(ICONS[icon], app).toBeDefined();
    }
    expect(ICONS.invoices).toBe(lucide.ReceiptText);
    expect(ICONS['chart-of-accounts']).toBe(lucide.ListTree);
    expect(ICONS['bank-accounts']).toBe(lucide.Landmark);
  });

  it('draws with stroke 1.9 and hides decorative icons from screen readers', () => {
    const { container } = render(<Icon name="add" />);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('stroke-width')).toBe('1.9');
    expect(svg).toHaveAttribute('aria-hidden', 'true');
    expect(svg.getAttribute('width')).toBe('16');
  });

  it('names an icon that is the only content', () => {
    const { getByRole } = render(<Icon name="delete" label="Delete" size={18} />);
    expect(getByRole('img', { name: 'Delete' })).toHaveAttribute('width', '18');
  });

  it('mirrors directional icons only (next, prev, back, forward, first, last, undo)', () => {
    for (const name of ['next', 'prev', 'back', 'forward', 'first', 'last', 'undo'] as IconName[]) {
      expect(DIRECTIONAL_ICONS.has(name), name).toBe(true);
    }
    const { container } = render(
      <>
        <Icon name="next" />
        <Icon name="add" />
      </>,
    );
    const [next, add] = container.querySelectorAll('svg');
    expect(next).toHaveClass('icon-dir');
    expect(add).not.toHaveClass('icon-dir');
  });

  it('has the assistant mark (AI-07): its own glyph, same stroke, not mirrored, not the AI sparkle', () => {
    expect(ICONS.assistant).toBeDefined();
    expect(ICONS.assistant).not.toBe(ICONS.ai);
    expect(DIRECTIONAL_ICONS.has('assistant')).toBe(false);
    const { container } = render(<Icon name="assistant" size={24} />);
    const svg = container.querySelector('svg')!;
    expect(svg).toHaveAttribute('stroke', 'currentColor');
    expect(svg).toHaveAttribute('stroke-width', '1.9');
    expect(svg).not.toHaveClass('icon-dir');
    expect(svg.querySelectorAll('path')).toHaveLength(2);
  });
});
