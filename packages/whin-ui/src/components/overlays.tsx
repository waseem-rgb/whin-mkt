'use client';

import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { cx, fillIn } from '../cx';
import { focusableIn, trapTab } from '../dom';
import { Icon, type IconName } from '../icons';
import { useUiLabels } from '../labels';
import { Button, IconButton } from './buttons';

type OverlayProps = {
  open: boolean;
  /** Escape, the close button or a click on the scrim. */
  onClose: () => void;
  title: string;
  description?: ReactNode;
  icon?: IconName;
  children?: ReactNode;
  /** The pinned action bar: Cancel (outline), then the primary action on the end. */
  footer?: ReactNode;
  className?: string;
};

// Overlays can sit on top of each other (a sheet asking about unsaved changes): the page stays
// locked until the last one closes, whatever order they close in.
let scrollLocks = 0;
let overflowBefore = '';

function lockScroll() {
  if (scrollLocks++ === 0) {
    overflowBefore = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
}

function unlockScroll() {
  if (--scrollLocks === 0) document.body.style.overflow = overflowBefore;
}

/**
 * What every overlay does (handbook §8): focus starts at the first field (or the first control),
 * Tab stays inside, Escape closes, focus returns to the trigger, and the page behind does not
 * scroll.
 */
function useOverlay(open: boolean, panel: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const trigger = document.activeElement as HTMLElement | null;
    const root = panel.current;
    if (root) {
      const items = focusableIn(root);
      const firstField = items.find((element) => element.matches('input, select, textarea'));
      const closeButton = root.querySelector<HTMLElement>('.overlay-head .icon-button');
      (firstField ?? items.find((element) => element !== closeButton) ?? items[0] ?? root).focus();
    }
    lockScroll();
    return () => {
      unlockScroll();
      if (trigger?.isConnected) trigger.focus();
    };
  }, [open, panel]);
}

function OverlayShell(
  props: OverlayProps & { kind: 'modal' | 'sheet'; size?: 'md' | 'lg'; requestClose: () => void },
) {
  const labels = useUiLabels();
  const panel = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const descriptionId = useId();
  // Drawn only once in the browser: an overlay open from the first render (e.g. a sheet opened
  // by its address) would otherwise differ between the server's HTML and the browser's.
  const [mounted, setMounted] = useState(false);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- once, after the first paint
  useEffect(() => setMounted(true), []);
  useOverlay(props.open && mounted, panel);
  if (!props.open || !mounted || typeof document === 'undefined') return null;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    // Keys pressed in an overlay opened on top of this one belong to that one.
    if (!panel.current?.contains(event.target as Node)) return;
    if (event.key === 'Escape') {
      event.stopPropagation();
      props.requestClose();
      return;
    }
    trapTab(event, panel.current);
  }

  function onScrimDown(event: MouseEvent<HTMLDivElement>) {
    if (event.target === event.currentTarget) props.requestClose();
  }

  return createPortal(
    <div className={cx('scrim', props.kind === 'sheet' && 'sheet')} onMouseDown={onScrimDown}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={props.description ? descriptionId : undefined}
        tabIndex={-1}
        className={cx(
          props.kind === 'sheet' ? 'side-sheet' : 'modal',
          props.size === 'lg' && 'lg',
          props.className,
        )}
        onKeyDown={onKeyDown}
      >
        <div className="overlay-head">
          {props.icon && <Icon name={props.icon} size={18} />}
          <div className="overlay-title">
            <h2 id={titleId} className="h2">
              {props.title}
            </h2>
            {props.description && <p id={descriptionId}>{props.description}</p>}
          </div>
          <IconButton icon="close" label={labels.close} tone="plain" onClick={props.requestClose} />
        </div>
        <div className="overlay-body">{props.children}</div>
        {props.footer && <div className="overlay-foot">{props.footer}</div>}
      </div>
    </div>,
    document.body,
  );
}

/** A dialog (440 px) for confirmations and short forms; full screen on phones. */
export function Modal(props: OverlayProps) {
  return <OverlayShell {...props} kind="modal" requestClose={props.onClose} />;
}

/**
 * A side sheet from the end side for editing a record: 440 px (720 px with size="lg"), 60 % on
 * tablets, full screen on phones, with a pinned action bar. With unsaved changes (`dirty`),
 * closing asks first.
 */
export function SideSheet(
  props: Omit<OverlayProps, 'footer'> & {
    size?: 'md' | 'lg';
    dirty?: boolean;
    /**
     * The pinned action bar. As a function it gets `requestClose`, so its Cancel asks about
     * unsaved changes like Escape and the close button do.
     */
    footer?: ReactNode | ((requestClose: () => void) => ReactNode);
  },
) {
  const labels = useUiLabels();
  const [asking, setAsking] = useState(false);
  const { onClose, dirty } = props;

  function requestClose() {
    if (dirty) setAsking(true);
    else onClose();
  }

  const footer = typeof props.footer === 'function' ? props.footer(requestClose) : props.footer;

  return (
    <>
      <OverlayShell {...props} footer={footer} kind="sheet" requestClose={requestClose} />
      <Modal
        open={props.open && asking}
        onClose={() => setAsking(false)}
        title={labels.unsavedTitle}
        description={labels.unsavedText}
        icon="warning"
        footer={
          <>
            <Button onClick={() => setAsking(false)}>{labels.keepEditing}</Button>
            <Button
              variant="danger"
              onClick={() => {
                setAsking(false);
                onClose();
              }}
            >
              {labels.discard}
            </Button>
          </>
        }
      />
    </>
  );
}

/**
 * A destructive confirmation that names the object ("Void invoice INV-DXB-00045?"). For
 * irreversible actions, `typeToConfirm` asks for the name or number to be typed first.
 */
type ConfirmProps = {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: string;
  description?: ReactNode;
  confirmLabel: string;
  /** The name or code the person must type. */
  typeToConfirm?: string;
  busy?: boolean;
};

export function ConfirmDialog(props: ConfirmProps) {
  // Mounted only while open, so the typed text starts empty every time.
  return props.open ? <OpenConfirm {...props} /> : null;
}

function OpenConfirm(props: ConfirmProps) {
  const labels = useUiLabels();
  const [typed, setTyped] = useState('');
  const inputId = useId();
  const ready = !props.typeToConfirm || typed.trim() === props.typeToConfirm;
  return (
    <Modal
      open
      onClose={props.onCancel}
      title={props.title}
      description={props.description}
      icon="warning"
      footer={
        <>
          <Button onClick={props.onCancel}>{labels.cancel}</Button>
          <Button
            variant="danger"
            icon="delete"
            loading={props.busy}
            aria-disabled={!ready || undefined}
            onClick={() => ready && props.onConfirm()}
          >
            {props.confirmLabel}
          </Button>
        </>
      }
    >
      {props.typeToConfirm && (
        <div className="field confirm-type">
          <label htmlFor={inputId}>
            {fillIn(labels.typeToConfirm, { value: props.typeToConfirm })}
          </label>
          <input
            id={inputId}
            className="ltr"
            autoComplete="off"
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
          />
        </div>
      )}
    </Modal>
  );
}
