import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { AppIcon, Logo } from './brand';
import { Button, buttonClass, IconButton, SegmentedControl } from './buttons';
import { Card, KpiCard, ProgressMeter } from './cards';
import { Avatar, Badge, Chip, initialsOf, StatusChip } from './chips';

describe('Logo', () => {
  it('is the WHIN FIN artwork, named WHIN-Finance, left to right in Arabic too', () => {
    renderUi(<Logo />);
    const logo = screen.getByRole('img', { name: 'WHIN-Finance' });
    expect(logo).toHaveClass('logo');
    expect(logo.tagName.toLowerCase()).toBe('svg');
    expect(logo.querySelector('.logo-word')).toBeTruthy();
    expect(logo.querySelectorAll('.logo-accent')).toHaveLength(2);
    expect(logo.querySelector('.logo-tag')).toBeTruthy();
  });

  it('takes the logo ink in the header', () => {
    renderUi(<Logo brand />);
    expect(screen.getByRole('img')).toHaveClass('logo-brand');
  });
});

describe('AppIcon', () => {
  it('puts the glyph on a tile of its hue, in three sizes', () => {
    const { container } = renderUi(
      <>
        <AppIcon icon="invoices" hue="amber" size="sm" />
        <AppIcon icon="invoices" hue="amber" />
        <AppIcon icon="invoices" hue="amber" size="lg" />
      </>,
    );
    const tiles = container.querySelectorAll('.app-icon');
    expect(tiles[0]).toHaveClass('hue-amber', 'app-icon-sm');
    expect(tiles[1]).not.toHaveClass('app-icon-sm');
    expect(tiles[2]).toHaveClass('app-icon-lg');
    expect(tiles[2]!.querySelector('svg')).toHaveAttribute('width', '26');
    expect(tiles[0]).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('Button', () => {
  it('has the handbook variants and the small size', () => {
    expect(buttonClass('primary')).toBe('btn btn-primary');
    expect(buttonClass('tertiary', 'sm')).toBe('btn btn-tertiary btn-sm');
    renderUi(
      <Button variant="danger" icon="delete">
        Delete
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Delete' });
    expect(button).toHaveClass('btn', 'btn-danger');
    expect(button).toHaveAttribute('type', 'button');
    expect(button.querySelector('svg')).toHaveAttribute('width', '18');
  });

  it('is outline by default', () => {
    renderUi(<Button>Edit</Button>);
    expect(screen.getByRole('button')).toHaveClass('btn-outline');
  });

  it('shows a spinner and aria-busy while loading, and does nothing when clicked', () => {
    const click = vi.fn();
    renderUi(
      <Button variant="primary" loading onClick={click}>
        Saving
      </Button>,
    );
    const button = screen.getByRole('button', { name: 'Saving' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button.querySelector('.spinner')).not.toBeNull();
    fireEvent.click(button);
    expect(click).not.toHaveBeenCalled();
  });

  it('carries a trailing chevron that mirrors in Arabic (wizard Next)', () => {
    renderUi(<Button trailingIcon="next">Next</Button>);
    expect(screen.getByRole('button').querySelector('svg')).toHaveClass('icon-dir');
  });
});

describe('IconButton', () => {
  it('uses its label as the accessible name and the tooltip', () => {
    renderUi(<IconButton icon="edit" label="Edit customer" tone="plain" />);
    const button = screen.getByRole('button', { name: 'Edit customer' });
    expect(button).toHaveAttribute('title', 'Edit customer');
    expect(button).toHaveClass('icon-button', 'plain');
  });
});

describe('SegmentedControl', () => {
  it('marks the chosen option and reports a change', () => {
    function Theme() {
      const [value, setValue] = useState<'light' | 'dark'>('light');
      return (
        <SegmentedControl
          label="Appearance"
          value={value}
          onChange={setValue}
          options={[
            { value: 'light', label: 'Light' },
            { value: 'dark', label: 'Dark' },
          ]}
        />
      );
    }
    renderUi(<Theme />);
    expect(screen.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(screen.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('group', { name: 'Appearance' })).toBeInTheDocument();
  });
});

describe('chips, badges and avatars', () => {
  it('shows a status as tone icon + word', () => {
    const { container } = renderUi(<StatusChip tone="warning">Due soon</StatusChip>);
    const chip = container.querySelector('.chip')!;
    expect(chip).toHaveClass('chip-warning');
    expect(chip).toHaveTextContent('Due soon');
    expect(chip.querySelector('svg')).toHaveClass('lucide-triangle-alert');
  });

  it('has plain chips for codes, left to right', () => {
    const { container } = renderUi(
      <Chip ltr icon="location">
        TRN 100234567800003
      </Chip>,
    );
    expect(container.querySelector('.chip')).toHaveClass('ltr');
    expect(container.querySelector('.chip')).not.toHaveClass('chip-info');
  });

  it('takes initials from the first and last word', () => {
    expect(initialsOf('Priya Sharma')).toBe('PS');
    expect(initialsOf('Ahmed bin Rashid')).toBe('AR');
    expect(initialsOf('omar')).toBe('O');
    expect(initialsOf('  ')).toBe('');
  });

  it('draws avatars in four sizes, hidden unless labelled', () => {
    const { container } = renderUi(
      <>
        <Avatar name="Priya Sharma" size="sm" />
        <Avatar name="Priya Sharma" size="xl" label="Priya Sharma" />
      </>,
    );
    const [small, large] = container.querySelectorAll('.avatar');
    expect(small).toHaveClass('avatar-sm');
    expect(small).toHaveAttribute('aria-hidden', 'true');
    expect(small).toHaveTextContent('PS');
    expect(screen.getByRole('img', { name: 'Priya Sharma' })).toBe(large);
  });

  it('counts with tabular digits', () => {
    const { container } = renderUi(<Badge count={57} muted />);
    expect(container.querySelector('.badge')).toHaveClass('num', 'badge-muted');
  });
});

describe('cards, KPIs and progress meters', () => {
  it('puts icon, H2 title and actions in the title row', () => {
    renderUi(
      <Card title="Lines" icon="list" actions={<Button size="sm">Add</Button>}>
        Body
      </Card>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'Lines' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add' }).closest('.card-actions')).not.toBeNull();
  });

  it('shows a KPI figure with its unit and bar', () => {
    renderUi(
      <KpiCard
        label="Cash in bank"
        value="248,500.00"
        unit="AED · as of 3 Nov 2026"
        progress={{ value: 70, valueText: '70 %' }}
      />,
    );
    expect(screen.getByRole('region', { name: 'Cash in bank' })).toHaveClass('kpi-card');
    expect(screen.getByText('248,500.00')).toHaveClass('kpi-value', 'num', 'ltr');
    expect(screen.getByRole('progressbar')).toHaveAttribute('aria-valuetext', '70 %');
  });

  it('keeps only figures left to right', () => {
    renderUi(<KpiCard label="Next tax deadline" value="28 Nov" />);
    expect(screen.getByText('28 Nov')).not.toHaveClass('ltr');
  });

  it('reports progress with values and keeps the bar between 0 and 100 %', () => {
    const { container } = renderUi(
      <ProgressMeter label="Storage" value={120} max={100} valueText="120 %" tone="error" />,
    );
    const bar = screen.getByRole('progressbar', { name: 'Storage' });
    expect(bar).toHaveAttribute('aria-valuenow', '120');
    expect(bar).toHaveAttribute('aria-valuemax', '100');
    expect(container.querySelector('.progress')).toHaveClass('progress-error');
    expect(container.querySelector<HTMLElement>('.progress-bar')!.style.width).toBe('100%');
  });
});
