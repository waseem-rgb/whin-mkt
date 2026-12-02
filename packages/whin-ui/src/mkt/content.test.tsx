// M05-01, M05-02: the colour field, a contrast row in words, asset tiles and the folder tree.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { AssetGrid, AssetTile, ColourField, ContrastRow, FolderTree } from './content';

describe('content components (M05)', () => {
  it('ColourField: the hex code is the value; the picker writes into it; errors are announced', () => {
    const onChange = vi.fn();
    render(<ColourField label="Primary" pickerLabel="Pick Primary" value="#1d4ed8" onChange={onChange} error="Enter a hex code" />);
    const input = screen.getByLabelText('Primary') as HTMLInputElement;
    expect(input.value).toBe('#1d4ed8');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    fireEvent.change(screen.getByLabelText('Pick Primary'), { target: { value: '#ff0000' } });
    expect(onChange).toHaveBeenCalledWith('#ff0000');
    expect(screen.getByRole('alert').textContent).toContain('Enter a hex code');
  });

  it('ContrastRow writes the ratio and the level in words', () => {
    render(
      <ul>
        <ContrastRow label="Body text on background" foreground="#777777" background="#ffffff" sample="Aa" ratioText="4.47 : 1" levelText="Below AA: hard to read" tone="warning" />
      </ul>,
    );
    expect(screen.getByText('4.47 : 1')).toBeTruthy();
    expect(screen.getByText('Below AA: hard to read')).toBeTruthy();
  });

  it('AssetTile is one button or link; FolderTree marks the current folder', () => {
    const onSelect = vi.fn();
    render(
      <AssetGrid label="Assets">
        <AssetTile name="Diwali banner" thumbUrl="/x.png" meta="1600 × 900" onSelect={onSelect} selected />
        <AssetTile name="Guide" thumbUrl={null} href="/content/assets/1" />
      </AssetGrid>,
    );
    fireEvent.click(screen.getByRole('button', { name: /Diwali banner/ }));
    expect(onSelect).toHaveBeenCalled();
    expect(screen.getByRole('link', { name: /Guide/ }).getAttribute('href')).toBe('/content/assets/1');
    const select = vi.fn();
    render(<FolderTree label="Folders" allLabel="All assets" noneLabel="Not in a folder" folders={[{ id: 'f1', name: 'Brand', depth: 0, count: 2 }, { id: 'f2', name: 'Logos', depth: 1 }]} selected="f2" onSelect={select} />);
    expect(screen.getByRole('button', { name: 'Logos' }).getAttribute('aria-current')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /Brand/ }));
    expect(select).toHaveBeenCalledWith('f1');
  });
});
