import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, LobbyRoom, ServerMessage } from '../shared/protocol';
import type { GameOutcome } from '../games/types';
import type { SignalPlayerView } from '../games/signal-lost';
import type { BluffPlayerView } from '../games/bluff';
import { useLocale, type MessageKey } from '../i18n';
import { SignalPlayerScreen } from './player/SignalPlayerScreen';
import { BluffPlayerScreen } from './player/BluffPlayerScreen';
import { ColorDot, ForwardIcon, LocaleSwitcher, MuteToggle, SessionScoreboard, Toast, useToast } from './ui';
import { bluffPlayerFeedback, signalPlayerFeedback, useFeedback } from './feedback';
import {
  clearSeat,
  loadLastCode,
  loadLastName,
  loadSeat,
  saveLastCode,
  saveLastName,
  saveSeat,
} from './storage';

type Phase = 'form' | 'connecting' | 'active' | 'closed';

interface Gate {
  code: string;
  token: string | null;
  name: string;
  attempt: number;
}

interface ActiveSeat {
  code: string;
  playerId: string;
  token: string;
  name: string;
}

interface GameState {
  view: unknown;
  deadline: number | null;
  offset: number;
  isOver: GameOutcome | null;
}

interface ClosedInfo {
  titleKey: MessageKey;
  /** Server-localized message; empty means "use the generic unavailable text". */
  message: string;
  /** Append the "that wasn't you?" guidance after the server message. */
  appendSuffix: boolean;
  canRejoin: boolean;
}

function normalizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
}

export function PlayerApp() {
  const { locale, t } = useLocale();
  const [phase, setPhase] = useState<Phase>('form');
  const [codeInput, setCodeInput] = useState('');
  const [nameInput, setNameInput] = useState(() => loadLastName());
  const [formError, setFormError] = useState('');
  const [gate, setGate] = useState<Gate | null>(null);
  const [online, setOnline] = useState(true);
  const [seat, setSeat] = useState<ActiveSeat | null>(null);
  const [room, setRoom] = useState<LobbyRoom | null>(null);
  const [game, setGame] = useState<GameState | null>(null);
  const [closed, setClosed] = useState<ClosedInfo | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const localeRef = useRef(locale);
  const { toast, show: showToast, dismiss: dismissToast } = useToast();

  // Live language switch: keep the latest locale for joins and tell the server
  // while connected so it re-sends this player's localized room/view.
  useEffect(() => {
    localeRef.current = locale;
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      try {
        const message: ClientMessage = { type: 'client:setLocale', locale };
        ws.send(JSON.stringify(message));
      } catch {
        // Socket closed between the state check and send; reconnect handles it.
      }
    }
  }, [locale]);

  // Decide the first screen once: a saved seat for the URL's room code (or the
  // last room this phone joined) gets silently restored; otherwise show the form.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const urlCode = normalizeCode(params.get('code') ?? '');
    const candidate = urlCode || normalizeCode(loadLastCode());
    const saved = candidate ? loadSeat(candidate) : null;
    if (saved && candidate) {
      setCodeInput(candidate);
      setSeat({
        code: candidate,
        playerId: saved.playerId,
        token: saved.token,
        name: saved.name || loadLastName(),
      });
      setNameInput(saved.name || loadLastName());
      setOnline(true);
      setPhase('connecting');
      setGate({ code: candidate, token: saved.token, name: saved.name, attempt: 0 });
    } else if (urlCode) {
      setCodeInput(urlCode);
    }
  }, []);

  // One WebSocket session per gate. The gate changes when we retry/reconnect.
  useEffect(() => {
    if (!gate) return;
    let cancelled = false;
    let joined = false;
    let stop = false;
    let retryTimer: number | undefined;
    let token: string | null = gate.token;
    const roomCode = gate.code;

    const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${wsProto}//${window.location.host}/ws`);
    wsRef.current = ws;

    const scheduleReconnect = () => {
      if (cancelled || stop) return;
      const delay = Math.min(4000, 350 * 2 ** Math.min(gate.attempt, 4));
      retryTimer = window.setTimeout(() => {
        if (cancelled) return;
        setGate((current) => {
          if (!current) return current;
          const nextToken = token ?? current.token;
          return {
            code: roomCode,
            token: nextToken,
            name: current.name,
            attempt: current.attempt + 1,
          };
        });
      }, delay);
    };

    ws.onopen = () => {
      if (cancelled) return;
      setOnline(true);
      // `wait: true` lets a phone arriving mid-game queue for the next round
      // instead of being rejected. Token reconnects are unaffected.
      const join: ClientMessage = token
        ? {
            type: 'player:join',
            code: roomCode,
            name: gate.name,
            token,
            locale: localeRef.current,
            wait: true,
          }
        : {
            type: 'player:join',
            code: roomCode,
            name: gate.name,
            locale: localeRef.current,
            wait: true,
          };
      ws.send(JSON.stringify(join));
    };

    ws.onmessage = (event) => {
      if (cancelled) return;
      let message: ServerMessage;
      try {
        message = JSON.parse(String(event.data)) as ServerMessage;
      } catch {
        return;
      }
      switch (message.type) {
        case 'player:joined': {
          joined = true;
          token = message.token;
          const seatName =
            message.room.players.find((p) => p.id === message.playerId)?.name ?? gate.name;
          saveSeat(message.code, {
            token: message.token,
            playerId: message.playerId,
            name: seatName,
          });
          saveLastCode(message.code);
          setSeat({ code: message.code, playerId: message.playerId, token: message.token, name: seatName });
          setNameInput(seatName);
          setRoom(message.room);
          setClosed(null);
          setFormError('');
          setOnline(true);
          setPhase('active');
          break;
        }
        case 'room:update':
          setRoom(message.room);
          // The host returned everyone to the lobby (Play again / switch game).
          if (message.room.status === 'lobby') setGame(null);
          break;
        case 'game:view':
          setGame({
            view: message.view,
            deadline: message.deadline,
            offset: message.serverNow - Date.now(),
            isOver: message.isOver,
          });
          setOnline(true);
          setPhase('active');
          break;
        case 'room:closed': {
          stop = true;
          clearSeat(roomCode);
          setClosed({
            titleKey:
              message.reason === 'host_started_new_room'
                ? 'player.hostStartedNewTitle'
                : 'player.roomClosedTitle',
            message: message.message,
            appendSuffix: false,
            canRejoin: false,
          });
          setGame(null);
          setRoom(null);
          setPhase('closed');
          setGate(null);
          break;
        }
        case 'error': {
          if (!joined) {
            // Pre-join failures (bad code, room full, game already running, bad name)
            // are final for this attempt: show the message on the form.
            stop = true;
            if (token) clearSeat(roomCode);
            setFormError(message.message);
            setCodeInput(roomCode);
            setGate(null);
            setPhase('form');
          } else if (message.code === 'SESSION_REPLACED') {
            stop = true;
            setClosed({
              titleKey: 'player.seatTakenTitle',
              message: message.message,
              appendSuffix: true,
              canRejoin: true,
            });
            setPhase('closed');
            setGate(null);
          } else {
            showToast(message.message);
          }
          break;
        }
        default:
          break;
      }
    };

    ws.onclose = () => {
      if (wsRef.current === ws) wsRef.current = null;
      if (cancelled || stop) return;
      setOnline(false);
      scheduleReconnect();
    };
    ws.onerror = () => {
      // onclose always follows; reconnection is handled there.
    };

    return () => {
      cancelled = true;
      if (retryTimer !== undefined) window.clearTimeout(retryTimer);
      if (wsRef.current === ws) wsRef.current = null;
      try {
        ws.close();
      } catch {
        // ignore
      }
    };
  }, [gate, showToast]);

  const sendAction = useCallback(
    (type: string, payload?: Record<string, unknown>) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        const message: ClientMessage = { type: 'player:action', action: { type, payload } };
        ws.send(JSON.stringify(message));
      } else {
        showToast(t('player.reconnectTryAgain'));
      }
    },
    [showToast, t],
  );

  const backToForm = useCallback(() => {
    setGate(null);
    setSeat(null);
    setRoom(null);
    setGame(null);
    setClosed(null);
    setOnline(true);
    setFormError('');
    setCodeInput('');
    setPhase('form');
    try {
      window.history.replaceState(null, '', '/play');
    } catch {
      // ignore
    }
  }, []);

  const submitJoin = useCallback(() => {
    const code = normalizeCode(codeInput);
    if (code.length !== 4) {
      setFormError(t('player.errorCodeLength'));
      return;
    }
    const cleanedName = nameInput.trim().replace(/\s+/g, ' ');
    const saved = loadSeat(code);
    if (!saved) {
      if (cleanedName.length === 0) {
        setFormError(t('player.errorNameRequired'));
        return;
      }
      if (cleanedName.length > 16) {
        setFormError(t('player.errorNameTooLong'));
        return;
      }
    }
    if (cleanedName.length > 0) saveLastName(cleanedName);
    setFormError('');
    setClosed(null);
    setOnline(true);
    setGame(null);
    setPhase('connecting');
    try {
      window.history.replaceState(null, '', `/play?code=${code}`);
    } catch {
      // ignore
    }
    setGate(
      saved
        ? { code, token: saved.token, name: saved.name || cleanedName, attempt: 0 }
        : { code, token: null, name: cleanedName, attempt: 0 },
    );
  }, [codeInput, nameInput, t]);

  const rejoinHere = useCallback(() => {
    if (!seat) {
      backToForm();
      return;
    }
    setClosed(null);
    setOnline(true);
    setPhase('connecting');
    setGate({ code: seat.code, token: seat.token, name: seat.name, attempt: 0 });
  }, [seat, backToForm]);

  // Sound/haptics derive purely from the incoming view; reset to null between games.
  const feedbackView = game ? (game.view as { game?: string }) : null;
  const feedbackSnapshot =
    game && feedbackView?.game === 'signal-lost'
      ? signalPlayerFeedback(game.view as SignalPlayerView)
      : game && feedbackView?.game === 'bluff'
        ? bluffPlayerFeedback(game.view as BluffPlayerView)
        : null;
  useFeedback(feedbackSnapshot);

  /* ------------------------------ RENDER ------------------------------ */

  if (phase === 'form') {
    return (
      <JoinForm
        code={codeInput}
        name={nameInput}
        error={formError}
        onCodeChange={(value) => {
          setCodeInput(normalizeCode(value));
          if (formError) setFormError('');
        }}
        onNameChange={(value) => {
          setNameInput(value);
          if (formError) setFormError('');
        }}
        onSubmit={submitJoin}
      />
    );
  }

  if (phase === 'connecting') {
    return (
      <div className="center-screen">
        <div className="card center-card">
          <div className="spinner" />
          <h1 style={{ fontSize: 24, fontWeight: 800 }} dir="auto">
            <bdi>
              {gate?.code ? t('player.joiningRoom', { code: gate.code }) : t('player.connecting')}
            </bdi>
          </h1>
          <p className="muted small" style={{ lineHeight: 1.5 }}>
            {online ? t('player.connectingSub') : t('player.connectingError')}
          </p>
          <button type="button" className="btn-secondary btn-small" onClick={backToForm}>
            {t('player.cancel')}
          </button>
          <div className="center-tools">
            <LocaleSwitcher />
          </div>
        </div>
      </div>
    );
  }

  if (phase === 'closed') {
    const info: ClosedInfo = closed ?? {
      titleKey: 'player.roomClosedTitle',
      message: '',
      appendSuffix: false,
      canRejoin: false,
    };
    const closedMessage = info.message || t('player.roomUnavailable');
    return (
      <div className="center-screen">
        <div className="card center-card">
          <div className="closed-top">
            <span style={{ fontSize: 40 }} aria-hidden>
              📡
            </span>
            <LocaleSwitcher />
          </div>
          <h1 style={{ fontSize: 24, fontWeight: 850 }}>{t(info.titleKey)}</h1>
          <p className="muted" style={{ lineHeight: 1.5 }} dir="auto">
            <bdi>{closedMessage}</bdi>
            {info.appendSuffix ? (
              <>
                {' '}
                <bdi>{t('player.sessionReplacedSuffix')}</bdi>
              </>
            ) : null}
          </p>
          {info.canRejoin ? (
            <button type="button" className="btn-primary" onClick={rejoinHere}>
              {t('player.takeSeatBack')}
            </button>
          ) : null}
          <button
            type="button"
            className={info.canRejoin ? 'btn-secondary' : 'btn-primary'}
            onClick={backToForm}
          >
            {info.canRejoin ? t('player.enterDifferentRoom') : t('player.joinAnotherRoom')}
          </button>
          <p className="tiny muted">{t('player.closedFooter')}</p>
        </div>
      </div>
    );
  }

  // phase === 'active'
  const gameView = game ? (game.view as { game?: string }) : null;
  const viewKind = gameView?.game;
  const currentName = seat?.name ?? '';

  return (
    <div className="player-page">
      <header className="player-top">
        <div className="player-top-brand">
          <span aria-hidden>🎉</span> {t('app.title')}
        </div>
        <div className="row" style={{ gap: 6 }}>
          <MuteToggle />
          <LocaleSwitcher compact />
          {seat ? <span className="pill pill-muted">{t('player.roomPill', { code: seat.code })}</span> : null}
          {!online ? <span className="pill pill-warn">{t('player.reconnecting')}</span> : null}
        </div>
      </header>

      {!online ? (
        <div className="reconnect-bar" role="status">
          {t('player.reconnectBar')}
        </div>
      ) : null}

      <main className="player-body">
        {game && viewKind === 'signal-lost' ? (
          <SignalPlayerScreen
            view={game.view as SignalPlayerView}
            deadline={game.deadline}
            offset={game.offset}
            action={sendAction}
            notify={showToast}
            colors={room?.colors}
            session={room?.session}
          />
        ) : game && viewKind === 'bluff' ? (
          <BluffPlayerScreen
            view={game.view as BluffPlayerView}
            deadline={game.deadline}
            offset={game.offset}
            action={sendAction}
            notify={showToast}
            colors={room?.colors}
            session={room?.session}
          />
        ) : room && room.status === 'lobby' ? (
          <LobbyWait room={room} youId={seat?.playerId ?? ''} name={currentName} />
        ) : room ? (
          <WaitingForGame room={room} youId={seat?.playerId ?? ''} name={currentName} />
        ) : (
          <div className="player-card">
            <div className="spinner" />
            <p className="center-text small muted">{t('player.gettingReady')}</p>
          </div>
        )}
      </main>

      <Toast toast={toast} onDismiss={dismissToast} />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Join form                                                           */
/* ------------------------------------------------------------------ */

function JoinForm({
  code,
  name,
  error,
  onCodeChange,
  onNameChange,
  onSubmit,
}: {
  code: string;
  name: string;
  error: string;
  onCodeChange: (value: string) => void;
  onNameChange: (value: string) => void;
  onSubmit: () => void;
}) {
  const { t } = useLocale();
  return (
    <div className="center-screen">
      <div className="card center-card">
        <div className="join-top">
          <LocaleSwitcher />
        </div>
        <div className="center-text">
          <div style={{ fontSize: 42 }} aria-hidden>
            🎉
          </div>
          <h1 style={{ fontSize: 28, fontWeight: 850, marginTop: 4 }}>{t('player.joinTitle')}</h1>
          <p className="muted small" style={{ marginTop: 6, lineHeight: 1.5 }}>
            {t('player.joinSubtitle')}
          </p>
        </div>
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <div className="field">
            <label htmlFor="room-code">{t('player.roomCodeLabel')}</label>
            <input
              id="room-code"
              className="input code-input"
              value={code}
              onChange={(event) => onCodeChange(event.target.value)}
              maxLength={4}
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              placeholder={t('player.codePlaceholder')}
              enterKeyHint="next"
              dir="ltr"
            />
          </div>
          <div className="field">
            <label htmlFor="player-name">{t('player.nameLabel')}</label>
            <input
              id="player-name"
              className="input"
              value={name}
              onChange={(event) => onNameChange(event.target.value)}
              maxLength={16}
              autoComplete="given-name"
              autoCapitalize="words"
              placeholder={t('player.namePlaceholder')}
              enterKeyHint="go"
              dir="auto"
            />
          </div>
          {error ? (
            <div className="error-box" role="alert" dir="auto">
              <bdi>{error}</bdi>
            </div>
          ) : null}
          <button className="btn-big" type="submit">
            {t('player.joinButton')} <ForwardIcon />
          </button>
        </form>
        <p className="tiny muted center-text" style={{ lineHeight: 1.5 }}>
          {t('player.joinFootnote')}
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Lobby waiting room (player)                                         */
/* ------------------------------------------------------------------ */

function LobbyWait({ room, youId, name }: { room: LobbyRoom; youId: string; name: string }) {
  const { t } = useLocale();
  const selected = room.games.find((g) => g.id === room.selectedGameId) ?? null;
  const count = room.players.length;
  const missing = selected ? selected.minPlayers - count : 0;
  return (
    <div className="stack">
      <div className="role-card crew">
        <div className="role-kicker" dir="auto">
          <bdi>{name ? t('lobby.youreInNamed', { name }) : t('lobby.youreIn')}</bdi>
        </div>
        <div className="role-name">{t('lobby.waitingHost')}</div>
        <p>{t('lobby.keepOpen')}</p>
      </div>

      <div className="player-card">
        <div className="section-label">{t('lobby.inLobby', { count })}</div>
        <div className="tap-list">
          {room.players.map((p) => (
            <div key={p.id} className={`pick-row${p.connected ? '' : ' dead'}`}>
              <span className="tap-main">
                <ColorDot color={room.colors[p.id]} />
                <bdi>{p.name}</bdi>
                {p.id === youId ? t('common.youSuffix') : ''}
              </span>
              <span className="tap-side">{p.connected ? t('lobby.ready') : t('lobby.offline')}</span>
            </div>
          ))}
        </div>
      </div>

      <SessionScoreboard session={room.session} colors={room.colors} className="player-card" />

      <div className="player-card">
        <div className="section-label">{t('lobby.upNext')}</div>
        {selected ? (
          <>
            <h2 dir="auto">
              <bdi>{selected.name}</bdi>
            </h2>
            <p className="small muted" style={{ marginTop: 6, lineHeight: 1.5 }}>
              {selected.description}
            </p>
            <div className="row" style={{ marginTop: 10 }}>
              <span className="pill pill-accent">
                {t('lobby.range', { min: selected.minPlayers, max: selected.maxPlayers })}
              </span>
              {count < selected.minPlayers ? (
                <span className="pill pill-warn">
                  {t(missing === 1 ? 'lobby.needsMore_one' : 'lobby.needsMore_other', { count: missing })}
                </span>
              ) : count > selected.maxPlayers ? (
                <span className="pill pill-danger">{t('lobby.tooMany')}</span>
              ) : (
                <span className="pill pill-ok">{t('lobby.enough')}</span>
              )}
            </div>
          </>
        ) : (
          <p className="small muted">{t('lobby.noGameYet')}</p>
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Joined after the game started: queued for the next round            */
/* ------------------------------------------------------------------ */

function WaitingForGame({ room, youId, name }: { room: LobbyRoom; youId: string; name: string }) {
  const { t } = useLocale();
  const isWaiting = room.waiting.some((p) => p.id === youId);
  return (
    <div className="stack">
      <div className="role-card crew">
        <div className="role-kicker" dir="auto">
          <bdi>{name ? t('lobby.youreInNamed', { name }) : t('lobby.youreIn')}</bdi>
        </div>
        <div className="role-name">{t('player.waitingNextGameTitle')}</div>
        <p>{room.status === 'ended' ? t('player.waitingNextGameBodyEnded') : t('player.waitingNextGameBody')}</p>
      </div>

      {isWaiting ? (
        <div className="player-card">
          <div className="section-label">{t('player.currentPlayers')}</div>
          <div className="tap-list">
            {room.players.map((p) => (
              <div key={p.id} className={`pick-row${p.connected ? '' : ' dead'}`}>
                <span className="tap-main">
                  <ColorDot color={room.colors[p.id]} />
                  <bdi>{p.name}</bdi>
                </span>
                <span className="tap-side">
                  {p.connected ? t('lobby.ready') : t('lobby.offline')}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      <SessionScoreboard session={room.session} colors={room.colors} className="player-card" />
    </div>
  );
}
