import { useCallback, useEffect, useRef, useState } from 'react';
import type { ClientMessage, LobbyRoom, ServerMessage } from '../shared/protocol';
import type { GameOutcome } from '../games/types';
import type { SignalPlayerView } from '../games/signal-lost';
import type { BluffPlayerView } from '../games/bluff';
import { SignalPlayerScreen } from './player/SignalPlayerScreen';
import { BluffPlayerScreen } from './player/BluffPlayerScreen';
import { Toast, useToast } from './ui';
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
  title: string;
  message: string;
  canRejoin: boolean;
}

function normalizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4);
}

export function PlayerApp() {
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
  const { toast, show: showToast, dismiss: dismissToast } = useToast();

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
      const join: ClientMessage = token
        ? { type: 'player:join', code: roomCode, name: gate.name, token }
        : { type: 'player:join', code: roomCode, name: gate.name };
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
            title:
              message.reason === 'host_started_new_room'
                ? 'The host started a new room'
                : 'Room closed',
            message: message.message,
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
              title: 'This seat opened somewhere else',
              message: `${message.message} If that wasn’t you, or you want this tab to be your controller, take the seat back below.`,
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
        showToast('Reconnecting… try that again in a moment.');
      }
    },
    [showToast],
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
      setFormError('Enter the 4-character room code shown on the host screen.');
      return;
    }
    const cleanedName = nameInput.trim().replace(/\s+/g, ' ');
    const saved = loadSeat(code);
    if (!saved) {
      if (cleanedName.length === 0) {
        setFormError('Enter a name so the table knows who you are.');
        return;
      }
      if (cleanedName.length > 16) {
        setFormError('Names can be at most 16 characters.');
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
  }, [codeInput, nameInput]);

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
          <h1 style={{ fontSize: 24, fontWeight: 800 }}>
            {gate?.code ? `Joining room ${gate.code}…` : 'Connecting…'}
          </h1>
          <p className="muted small" style={{ lineHeight: 1.5 }}>
            {online
              ? 'Talking to the game server.'
              : 'Can’t reach the game server yet — still trying. Check that you’re on the same Wi-Fi as the host.'}
          </p>
          <button type="button" className="btn-secondary btn-small" onClick={backToForm}>
            Cancel
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'closed') {
    const info = closed ?? {
      title: 'Room closed',
      message: 'The room is no longer available.',
      canRejoin: false,
    };
    return (
      <div className="center-screen">
        <div className="card center-card">
          <div style={{ fontSize: 40 }} aria-hidden>
            📡
          </div>
          <h1 style={{ fontSize: 24, fontWeight: 850 }}>{info.title}</h1>
          <p className="muted" style={{ lineHeight: 1.5 }}>
            {info.message}
          </p>
          {info.canRejoin ? (
            <button type="button" className="btn-primary" onClick={rejoinHere}>
              Take my seat back
            </button>
          ) : null}
          <button
            type="button"
            className={info.canRejoin ? 'btn-secondary' : 'btn-primary'}
            onClick={backToForm}
          >
            {info.canRejoin ? 'Enter a different room' : 'Join another room'}
          </button>
          <p className="tiny muted">Rooms are in memory only — when the host closes the page, the room ends.</p>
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
          <span aria-hidden>🎉</span> Party Platform
        </div>
        <div className="row" style={{ gap: 6 }}>
          {seat ? <span className="pill pill-muted">Room {seat.code}</span> : null}
          {!online ? <span className="pill pill-warn">Reconnecting…</span> : null}
        </div>
      </header>

      {!online ? (
        <div className="reconnect-bar" role="status">
          Connection lost — reconnecting you to your seat…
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
          />
        ) : game && viewKind === 'bluff' ? (
          <BluffPlayerScreen
            view={game.view as BluffPlayerView}
            deadline={game.deadline}
            offset={game.offset}
            action={sendAction}
            notify={showToast}
          />
        ) : room && room.status === 'lobby' ? (
          <LobbyWait room={room} youId={seat?.playerId ?? ''} name={currentName} />
        ) : (
          <div className="player-card">
            <div className="spinner" />
            <p className="center-text small muted">Getting the game ready…</p>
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
  return (
    <div className="center-screen">
      <div className="card center-card">
        <div className="center-text">
          <div style={{ fontSize: 42 }} aria-hidden>
            🎉
          </div>
          <h1 style={{ fontSize: 28, fontWeight: 850, marginTop: 4 }}>Join the party</h1>
          <p className="muted small" style={{ marginTop: 6, lineHeight: 1.5 }}>
            Enter the room code shown on the host screen.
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
            <label htmlFor="room-code">Room code</label>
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
              placeholder="ABCD"
              enterKeyHint="next"
            />
          </div>
          <div className="field">
            <label htmlFor="player-name">Your name</label>
            <input
              id="player-name"
              className="input"
              value={name}
              onChange={(event) => onNameChange(event.target.value)}
              maxLength={16}
              autoComplete="given-name"
              autoCapitalize="words"
              placeholder="e.g. Sam"
              enterKeyHint="go"
            />
          </div>
          {error ? (
            <div className="error-box" role="alert">
              {error}
            </div>
          ) : null}
          <button className="btn-big" type="submit">
            Join room ▶
          </button>
        </form>
        <p className="tiny muted center-text" style={{ lineHeight: 1.5 }}>
          No install, no account. Your phone just needs to be on the same Wi-Fi as the host. Already
          had a seat? Entering the same code brings it right back.
        </p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Lobby waiting room (player)                                         */
/* ------------------------------------------------------------------ */

function LobbyWait({ room, youId, name }: { room: LobbyRoom; youId: string; name: string }) {
  const selected = room.games.find((g) => g.id === room.selectedGameId) ?? null;
  const count = room.players.length;
  return (
    <div className="stack">
      <div className="role-card crew">
        <div className="role-kicker">You’re in{name ? `, ${name}` : ''}</div>
        <div className="role-name">Waiting for the host…</div>
        <p>
          Keep this page open. When the host starts the game, this phone becomes your secret
          controller.
        </p>
      </div>

      <div className="player-card">
        <div className="section-label">In the lobby ({count})</div>
        <div className="tap-list">
          {room.players.map((p) => (
            <div key={p.id} className={`pick-row${p.connected ? '' : ' dead'}`}>
              <span className="tap-main">
                {p.name}
                {p.id === youId ? ' (you)' : ''}
              </span>
              <span className="tap-side">{p.connected ? 'ready' : 'offline'}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="player-card">
        <div className="section-label">Up next</div>
        {selected ? (
          <>
            <h2>{selected.name}</h2>
            <p className="small muted" style={{ marginTop: 6, lineHeight: 1.5 }}>
              {selected.description}
            </p>
            <div className="row" style={{ marginTop: 10 }}>
              <span className="pill pill-accent">
                {selected.minPlayers}–{selected.maxPlayers} players
              </span>
              {count < selected.minPlayers ? (
                <span className="pill pill-warn">
                  Needs {selected.minPlayers - count} more player{selected.minPlayers - count === 1 ? '' : 's'}
                </span>
              ) : count > selected.maxPlayers ? (
                <span className="pill pill-danger">Too many players for this game</span>
              ) : (
                <span className="pill pill-ok">Enough players</span>
              )}
            </div>
          </>
        ) : (
          <p className="small muted">The host hasn’t picked a game yet. Chat while you wait!</p>
        )}
      </div>
    </div>
  );
}
