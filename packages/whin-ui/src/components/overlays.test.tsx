import { act, fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderUi } from '../../test/render';
import { Button } from './buttons';
import { ConfirmDialog, Modal, SideSheet } from './overlays';
import { Toast, ToastProvider, useToast } from './toast';

function SheetExample(props: { dirty?: boolean; size?: 'md' | 'lg'; onClose?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Edit customer</Button>
      <SideSheet
        open={open}
        size={props.size}
        dirty={props.dirty}
        onClose={() => {
          props.onClose?.();
          setOpen(false);
        }}
        title="Edit contact details"
        description="Changes apply at once."
        footer={
          <>
            <Button>Cancel</Button>
            <Button variant="primary">Save</Button>
          </>
        }
      >
        <label htmlFor="phone">Mobile phone</label>
        <input id="phone" />
        <label htmlFor="street">Address line 1</label>
        <input id="street" />
      </SideSheet>
    </>
  );
}

describe('SideSheet', () => {
  it('opens as a labelled dialog from the end side, focus on the first field', () => {
    renderUi(<SheetExample size="lg" />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit customer' }));
    const sheet = screen.getByRole('dialog', { name: 'Edit contact details' });
    expect(sheet).toHaveClass('side-sheet', 'lg');
    expect(sheet).toHaveAttribute('aria-modal', 'true');
    expect(sheet).toHaveAccessibleDescription('Changes apply at once.');
    expect(sheet.parentElement).toHaveClass('scrim', 'sheet');
    expect(screen.getByLabelText('Mobile phone')).toHaveFocus();
    expect(document.body.style.overflow).toBe('hidden');
    expect(sheet.querySelector('.overlay-foot')).toHaveTextContent('CancelSave');
  });

  it('keeps Tab inside, closes on Escape and gives focus back to the trigger', () => {
    renderUi(<SheetExample />);
    const trigger = screen.getByRole('button', { name: 'Edit customer' });
    trigger.focus();
    fireEvent.click(trigger);
    const save = screen.getByRole('button', { name: 'Save' });
    save.focus();
    fireEvent.keyDown(save, { key: 'Tab' });
    expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus();
    fireEvent.keyDown(document.activeElement!, { key: 'Tab', shiftKey: true });
    expect(save).toHaveFocus();
    fireEvent.keyDown(save, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(trigger).toHaveFocus();
    expect(document.body.style.overflow).toBe('');
  });

  it('asks before closing with unsaved changes: keep editing, or discard', () => {
    const onClose = vi.fn();
    renderUi(<SheetExample dirty onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit customer' }));
    fireEvent.keyDown(screen.getByLabelText('Mobile phone'), { key: 'Escape' });
    const ask = screen.getByRole('dialog', { name: 'Discard unsaved changes?' });
    expect(ask).toHaveClass('modal');
    fireEvent.click(screen.getByRole('button', { name: 'Keep editing' }));
    expect(screen.getByRole('dialog', { name: 'Edit contact details' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' })[0]!);
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.overflow).toBe('');
  });

  it('a footer given as a function gets requestClose, so Cancel asks too', () => {
    const onClose = vi.fn();
    renderUi(
      <SideSheet
        open
        dirty
        onClose={onClose}
        title="Edit contact details"
        footer={(requestClose) => <Button onClick={requestClose}>Cancel</Button>}
      >
        <input aria-label="Mobile phone" />
      </SideSheet>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.getByRole('dialog', { name: 'Discard unsaved changes?' })).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('Modal', () => {
  it('closes on a click on the scrim, not inside', () => {
    const onClose = vi.fn();
    renderUi(
      <Modal open onClose={onClose} title="Disable Jonas Becker?" icon="warning">
        <p>He can no longer sign in.</p>
      </Modal>,
    );
    fireEvent.mouseDown(screen.getByText('He can no longer sign in.'));
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.mouseDown(screen.getByRole('dialog').parentElement!);
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByRole('dialog')).toHaveClass('modal');
  });
});

describe('ConfirmDialog', () => {
  it('names the object and, for irreversible actions, waits for the code to be typed', () => {
    const onConfirm = vi.fn();
    renderUi(
      <ConfirmDialog
        open
        onCancel={() => {}}
        onConfirm={onConfirm}
        title="Void invoice INV-DXB-00045?"
        description="This cannot be undone."
        confirmLabel="Void invoice"
        typeToConfirm="INV-DXB-00045"
      />,
    );
    const confirm = screen.getByRole('button', { name: 'Void invoice' });
    expect(confirm).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(confirm);
    expect(onConfirm).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Type INV-DXB-00045 to confirm'), {
      target: { value: 'INV-DXB-00045' },
    });
    expect(confirm).not.toHaveAttribute('aria-disabled');
    fireEvent.click(confirm);
    expect(onConfirm).toHaveBeenCalledOnce();
  });
});

function ToastExample(props: { onUndo: () => void }) {
  const toast = useToast();
  return (
    <Button
      onClick={() =>
        toast.show({ message: 'Customer saved', action: { label: 'Undo', onClick: props.onUndo } })
      }
    >
      Save
    </Button>
  );
}

describe('toasts', () => {
  afterEach(() => vi.useRealTimers());

  it('appear in a polite live region with Undo and Dismiss, and go by themselves', () => {
    vi.useFakeTimers();
    const onUndo = vi.fn();
    renderUi(
      <ToastProvider>
        <ToastExample onUndo={onUndo} />
      </ToastProvider>,
    );
    const region = screen.getByRole('status', { name: 'Notifications' });
    expect(region).toHaveAttribute('aria-live', 'polite');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(region).toHaveTextContent('Customer saved');
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(onUndo).toHaveBeenCalledOnce();
    expect(region).toBeEmptyDOMElement();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    act(() => vi.advanceTimersByTime(10000));
    expect(region).toBeEmptyDOMElement();
  });

  it('shows the tone icon', () => {
    const { container } = renderUi(<Toast tone="error" message="Not saved" onDismiss={() => {}} />);
    expect(container.querySelector('.toast')).toHaveClass('toast-error');
    expect(container.querySelector('svg')).toHaveClass('lucide-circle-x');
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });
});
