// M09-01: the flow canvas — nodes as focusable buttons, keyboard select / move / delete, yes / no
// lines, mirrored positions in RTL, drop from a palette, zoom buttons, read only.
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { FlowCanvas, type FlowCanvasLabels, type FlowNode } from './flow-canvas';

const labels: FlowCanvasLabels = { zoomIn: 'Zoom in', zoomOut: 'Zoom out', fit: 'Fit', yes: 'Yes', no: 'No', keyboardHelp: 'Arrows move', port: (port) => `Connect ${port}` };
const nodes: FlowNode[] = [
  { id: 'trigger', x: 0, y: -150, title: 'When a form is sent', ports: ['next'], movable: false, kind: 'trigger' },
  { id: 'branch-1', x: 0, y: 0, title: 'If / else', subtitle: 'Opened the email', ports: ['yes', 'no'], stats: 'Reached 4', badges: [{ text: 'To fill', tone: 'warning' }] },
  { id: 'email-1', x: -150, y: 150, title: 'Send email', ports: ['next'], invalid: true, badges: [{ text: 'Choose a template', tone: 'error' }] },
];
const edges = [
  { from: 'trigger', to: 'branch-1', port: 'next' as const },
  { from: 'branch-1', to: 'email-1', port: 'yes' as const },
];

describe('FlowCanvas (M09-01)', () => {
  it('draws nodes as buttons with their words, lines with yes / no, and stats', () => {
    const { container } = render(<FlowCanvas label="Steps" nodes={nodes} edges={edges} labels={labels} />);
    expect(screen.getAllByRole('button', { name: /If \/ else\. Opened the email\. To fill\. Arrows move/ })).toHaveLength(1);
    expect(screen.getByText('Reached 4')).toBeInTheDocument();
    expect(container.querySelectorAll('.mkt-flow-edge')).toHaveLength(2);
    expect(container.querySelector('.mkt-flow-edge.is-yes text')?.textContent).toBe('Yes');
    expect(container.querySelector('[data-flow-node="email-1"]')).toHaveClass('is-invalid');
    expect(container.querySelector('[data-flow-node="email-1"]')).toHaveStyle({ left: `${-150 - 104}px` });
  });

  it('selects, moves and deletes from the keyboard; the trigger cannot move', () => {
    const onSelect = vi.fn();
    const onMove = vi.fn();
    const onDelete = vi.fn();
    render(<FlowCanvas label="Steps" nodes={nodes} edges={edges} labels={labels} onSelect={onSelect} onMove={onMove} onDelete={onDelete} />);
    const branch = screen.getByRole('button', { name: /^If \/ else/ });
    fireEvent.keyDown(branch, { key: 'Enter' });
    expect(onSelect).toHaveBeenLastCalledWith('branch-1');
    fireEvent.keyDown(branch, { key: 'ArrowRight' });
    expect(onMove).toHaveBeenLastCalledWith('branch-1', 10, 0);
    fireEvent.keyDown(branch, { key: 'ArrowDown', shiftKey: true });
    expect(onMove).toHaveBeenLastCalledWith('branch-1', 0, 50);
    fireEvent.keyDown(branch, { key: 'Delete' });
    expect(onDelete).toHaveBeenCalledWith('branch-1');
    fireEvent.keyDown(branch, { key: 'Escape' });
    expect(onSelect).toHaveBeenLastCalledWith(null);
    const trigger = screen.getByRole('button', { name: /^When a form is sent/ });
    fireEvent.keyDown(trigger, { key: 'Delete' });
    fireEvent.keyDown(trigger, { key: 'ArrowUp' });
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(onMove).toHaveBeenCalledTimes(2);
  });

  it('mirrors positions and arrow keys in RTL', () => {
    const onMove = vi.fn();
    const { container } = render(<FlowCanvas label="Steps" nodes={nodes} edges={edges} labels={labels} rtl onMove={onMove} />);
    expect(container.querySelector('[data-flow-node="email-1"]')).toHaveStyle({ left: `${150 - 104}px` });
    fireEvent.keyDown(screen.getByRole('button', { name: /^If \/ else/ }), { key: 'ArrowRight' });
    expect(onMove).toHaveBeenLastCalledWith('branch-1', -10, 0);
  });

  it('takes drops from a palette, zooms with buttons, and is read only when asked', () => {
    const onDrop = vi.fn();
    const onDelete = vi.fn();
    const { container, rerender } = render(<FlowCanvas label="Steps" nodes={nodes} edges={edges} labels={labels} onDrop={onDrop} />);
    const viewport = container.querySelector('.mkt-flow-viewport')!;
    fireEvent.drop(viewport, { dataTransfer: { getData: () => 'send_sms' }, clientX: 10, clientY: 20 });
    expect(onDrop).toHaveBeenCalledWith('send_sms', expect.any(Number), expect.any(Number));
    expect(screen.getByText('100%')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
    expect(screen.getByText('120%')).toBeInTheDocument();
    rerender(<FlowCanvas label="Steps" nodes={nodes} edges={edges} labels={labels} readOnly onDelete={onDelete} onDrop={onDrop} />);
    expect(container.querySelectorAll('.mkt-flow-port')).toHaveLength(0);
    fireEvent.keyDown(screen.getByRole('button', { name: /^If \/ else/ }), { key: 'Delete' });
    expect(onDelete).not.toHaveBeenCalled();
  });
});
