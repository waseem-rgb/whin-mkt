'use client';

import {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { cx } from '../cx';
import { Icon } from '../icons';
import { useUiLabels } from '../labels';
import { Button, IconButton } from './buttons';
import { TONE_ICONS, type Tone } from './chips';

export type ToastInput = {
  tone?: Exclude<Tone, 'neutral'>;
  message: string;
  /** An optional action, e.g. Undo. */
  action?: { label: string; onClick: () => void };
  /** Milliseconds before it goes away by itself (0: stays until dismissed). */
  duration?: number;
};

type ShownToast = ToastInput & { id: number };

type ToastApi = { show: (toast: ToastInput) => number; dismiss: (id: number) => void };

const ToastContext = createContext<ToastApi | null>(null);

/** A toast after every successful save (handbook §8): tone icon, message, optional Undo, Dismiss. */
export function Toast(props: ToastInput & { onDismiss: () => void }) {
  const labels = useUiLabels();
  const tone = props.tone ?? 'success';
  return (
    <div className={cx('toast', `toast-${tone}`)}>
      <Icon name={TONE_ICONS[tone]} size={18} />
      <span className="toast-message">{props.message}</span>
      {props.action && (
        <Button
          variant="tertiary"
          size="sm"
          onClick={() => {
            props.action!.onClick();
            props.onDismiss();
          }}
        >
          {props.action.label}
        </Button>
      )}
      <IconButton
        icon="close"
        label={labels.dismiss}
        tone="plain"
        size="sm"
        onClick={props.onDismiss}
      />
    </div>
  );
}

/** Holds the toasts in one polite live region; call useToast().show({ message }) anywhere below. */
export function ToastProvider(props: { children: ReactNode }) {
  const labels = useUiLabels();
  const [toasts, setToasts] = useState<ShownToast[]>([]);
  const nextId = useRef(1);

  const dismiss = useCallback((id: number) => {
    setToasts((shown) => shown.filter((toast) => toast.id !== id));
  }, []);

  const show = useCallback(
    (toast: ToastInput) => {
      const id = nextId.current++;
      setToasts((shown) => [...shown, { ...toast, id }]);
      const duration = toast.duration ?? (toast.action ? 10000 : 6000);
      if (duration > 0) setTimeout(() => dismiss(id), duration);
      return id;
    },
    [dismiss],
  );

  const api = useMemo(() => ({ show, dismiss }), [show, dismiss]);

  return (
    <ToastContext.Provider value={api}>
      {props.children}
      <div
        className="toast-region"
        role="status"
        aria-live="polite"
        aria-label={labels.notifications}
      >
        {toasts.map((toast) => (
          <Toast key={toast.id} {...toast} onDismiss={() => dismiss(toast.id)} />
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const api = useContext(ToastContext);
  if (!api) throw new Error('useToast needs <ToastProvider> around it');
  return api;
}
