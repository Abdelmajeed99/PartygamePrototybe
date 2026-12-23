import { useCallback, useEffect, useReducer, useState } from 'react';

export interface ToastState {
  id: number;
  text: string;
}

let toastCounter = 0;

export function useToast() {
  const [toast, setToast] = useState<ToastState | null>(null);
  const show = useCallback((text: string) => {
    toastCounter += 1;
    setToast({ id: toastCounter, text });
  }, []);
  const dismiss = useCallback((id: number) => {
    setToast((current) => (current && current.id === id ? null : current));
  }, []);
  return { toast, show, dismiss };
}

export function Toast({ toast, onDismiss }: { toast: ToastState | null; onDismiss: (id: number) => void }) {
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => onDismiss(toast.id), 3400);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);
  if (!toast) return null;
  return (
    <div className="toast" role="status" aria-live="polite">
      {toast.text}
    </div>
  );
}

/**
 * Counts down to an absolute server deadline. `offset` is (serverNow - localNow)
 * sampled when the view arrived, so phone clock skew does not matter.
 */
export function Countdown({ deadline, offset }: { deadline: number | null; offset: number }) {
  const [, tick] = useReducer((x: number) => x + 1, 0);
  useEffect(() => {
    if (deadline === null) return;
    const timer = window.setInterval(tick, 250);
    return () => window.clearInterval(timer);
  }, [deadline]);
  if (deadline === null) return null;
  const remaining = Math.max(0, deadline - (Date.now() + offset));
  const total = Math.ceil(remaining / 1000);
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return (
    <span className={`countdown${total <= 10 ? ' countdown-urgent' : ''}`} aria-label="Time remaining">
      {minutes}:{String(seconds).padStart(2, '0')}
    </span>
  );
}

export function optionLetter(index: number): string {
  return String.fromCharCode(65 + index);
}

/** Shared "connecting / closed" screen for the host. */
export function HostClosedScreen({
  title,
  message,
  actionLabel,
  onAction,
}: {
  title: string;
  message: string;
  actionLabel: string;
  onAction: () => void;
}) {
  return (
    <div className="center-screen">
      <div className="card center-card">
        <div style={{ fontSize: 40 }} aria-hidden>
          📡
        </div>
        <h1 style={{ fontSize: 26, fontWeight: 850 }}>{title}</h1>
        <p className="muted" style={{ lineHeight: 1.5 }}>
          {message}
        </p>
        <button className="btn-primary" onClick={onAction} type="button">
          {actionLabel}
        </button>
        <p className="small muted">Rooms live in memory only and end when the host page disconnects.</p>
      </div>
    </div>
  );
}
