import { useCallback, useEffect, useReducer, useState } from 'react';
import { formatOptionLetter, useLocale, type LocaleCode } from '../i18n';
import type { SessionScoreboard as SessionScoreboardData } from '../shared/protocol';
import { isMuted, setMuted } from './feedback';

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
    <div className="toast" role="status" aria-live="polite" dir="auto">
      {toast.text}
    </div>
  );
}

/**
 * Counts down to an absolute server deadline. `offset` is (serverNow - localNow)
 * sampled when the view arrived, so phone clock skew does not matter.
 */
export function Countdown({ deadline, offset }: { deadline: number | null; offset: number }) {
  const { t, n } = useLocale();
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
    <span
      className={`countdown${total <= 10 ? ' countdown-urgent' : ''}`}
      aria-label={t('countdown.remaining')}
      dir="ltr"
    >
      {n(minutes)}:{n(String(seconds).padStart(2, '0'))}
    </span>
  );
}

/** Small fixed-colour dot shown beside a player's name. */
export function ColorDot({ color, className = '' }: { color?: string; className?: string }) {
  return (
    <span
      className={`color-dot${className ? ` ${className}` : ''}`}
      style={color ? { background: color, borderColor: color } : undefined}
      aria-hidden
    />
  );
}

/** One persisted sound/haptics mute control for the header. */
export function MuteToggle() {
  const { t } = useLocale();
  const [muted, setMutedState] = useState(() => isMuted());
  const label = muted ? t('feedback.unmute') : t('feedback.mute');
  return (
    <button
      type="button"
      className={`mute-toggle${muted ? ' muted' : ''}`}
      aria-label={label}
      title={label}
      aria-pressed={muted}
      onClick={() => {
        const next = !muted;
        setMuted(next);
        setMutedState(next);
      }}
    >
      <span aria-hidden>{muted ? '🔇' : '🔊'}</span>
    </button>
  );
}

/** Session scoreboard across every completed game in the room. */
export function SessionScoreboard({
  session,
  colors,
  className = '',
}: {
  session: SessionScoreboardData | null | undefined;
  colors?: Record<string, string>;
  className?: string;
}) {
  const { t, n } = useLocale();
  if (!session || session.gamesPlayed === 0) return null;
  const ranked = [...session.players].sort(
    (a, b) => b.wins - a.wins || b.gamesPlayed - a.gamesPlayed || a.name.localeCompare(b.name),
  );
  return (
    <div className={`session-board${className ? ` ${className}` : ''}`}>
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}>
        <div className="section-label" style={{ marginBottom: 0 }}>
          {t('session.title')}
        </div>
        <span className="pill pill-muted">
          {t('session.gamesPlayed', { count: session.gamesPlayed })}
        </span>
      </div>
      <table className="session-table">
        <thead>
          <tr>
            <th>{t('session.player')}</th>
            <th>{t('session.wins')}</th>
            <th>{t('session.games')}</th>
          </tr>
        </thead>
        <tbody>
          {ranked.map((entry) => (
            <tr key={entry.playerId}>
              <td>
                <span className="session-name">
                  <ColorDot color={colors?.[entry.playerId]} />
                  <bdi>{entry.name}</bdi>
                </span>
              </td>
              <td>{n(entry.wins)}</td>
              <td>{n(entry.gamesPlayed)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Locale-aware option letter (A, B, C… / أ, ب, ج…). */
export function optionLetter(index: number, locale: LocaleCode = 'en'): string {
  return formatOptionLetter(locale, index);
}

/**
 * Direction-implying icon. The glyph always points forward in the reading
 * direction; CSS mirrors it under `dir="rtl"`.
 */
export function ForwardIcon() {
  return (
    <svg
      className="dir-icon"
      viewBox="0 0 16 16"
      width="0.85em"
      height="0.85em"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      focusable="false"
    >
      <path d="M2.5 8h10" />
      <path d="M8.5 3.8 12.7 8l-4.2 4.2" />
    </svg>
  );
}

/**
 * Per-client language control: a settings icon plus a native-language select.
 * Changing it updates this client only (stored in localStorage) and, while a
 * socket is open, the app pushes `client:setLocale` to the server.
 */
export function LocaleSwitcher({ compact = false }: { compact?: boolean }) {
  const { locale, setLocale, t, locales } = useLocale();
  return (
    <label className={`locale-switcher${compact ? ' compact' : ''}`} title={t('language.label')}>
      <span className="locale-icon" aria-hidden>
        ⚙
      </span>
      <span className="sr-only">{t('language.label')}</span>
      <select
        className="locale-select"
        aria-label={t('language.settingsAria')}
        value={locale}
        onChange={(event) => setLocale(event.target.value)}
      >
        {locales.map((definition) => (
          <option key={definition.id} value={definition.id} lang={definition.id}>
            {definition.nativeName}
          </option>
        ))}
      </select>
    </label>
  );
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
  const { t } = useLocale();
  return (
    <div className="center-screen">
      <div className="card center-card">
        <div className="closed-top">
          <span style={{ fontSize: 40 }} aria-hidden>
            📡
          </span>
          <LocaleSwitcher />
        </div>
        <h1 style={{ fontSize: 26, fontWeight: 850 }} dir="auto">
          {title}
        </h1>
        <p className="muted" style={{ lineHeight: 1.5 }} dir="auto">
          <bdi>{message}</bdi>
        </p>
        <button className="btn-primary" onClick={onAction} type="button">
          {actionLabel}
        </button>
        <p className="small muted">
          <bdi>{t('app.footerNote')}</bdi>
        </p>
      </div>
    </div>
  );
}
