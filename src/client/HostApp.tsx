import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { LobbyRoom, ServerMessage, ClientMessage } from '../shared/protocol';
import type { GameOutcome } from '../games/types';
import { BluffHostBoard } from './host/BluffHostBoard';
import { SignalLostHostBoard } from './host/SignalLostHostBoard';
import { HostClosedScreen, Toast, useToast } from './ui';

type HostPhase = 'connecting' | 'lobby' | 'game' | 'closed';

interface HostGameState {
  view: unknown;
  deadline: number | null;
  offset: number;
  isOver: GameOutcome | null;
}

export function HostApp() {
  const [sessionSeq, setSessionSeq] = useState(0);
  const [phase, setPhase] = useState<HostPhase>('connecting');
  const [room, setRoom] = useState<LobbyRoom | null>(null);
  const [code, setCode] = useState('');
  const [lanUrl, setLanUrl] = useState('');
  const [joinUrl, setJoinUrl] = useState('');
  const [gameState, setGameState] = useState<HostGameState | null>(null);
  const [closedMessage, setClosedMessage] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const { toast, show: showToast, dismiss: dismissToast } = useToast();

  useEffect(() => {
    let cancelled = false;
    let welcomed = false;

    setPhase('connecting');
    setRoom(null);
    setGameState(null);
    setClosedMessage('');
    setCode('');
    setLanUrl('');
    setJoinUrl('');

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      if (cancelled) return;
      const message: ClientMessage = { type: 'host:create' };
      ws.send(JSON.stringify(message));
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
        case 'room:created':
          welcomed = true;
          setCode(message.code);
          setLanUrl(message.lanUrl);
          setJoinUrl(message.joinUrl);
          setRoom(message.room);
          setGameState(null);
          setClosedMessage('');
          setPhase('lobby');
          break;
        case 'room:update':
          setRoom(message.room);
          break;
        case 'game:hostView':
          setGameState({
            view: message.view,
            deadline: message.deadline,
            offset: message.serverNow - Date.now(),
            isOver: message.isOver,
          });
          setPhase('game');
          break;
        case 'room:closed':
          setClosedMessage(message.message);
          setPhase('closed');
          break;
        case 'error':
          if (!welcomed) {
            setClosedMessage(message.message);
            setPhase('closed');
          } else {
            showToast(message.message);
          }
          break;
        default:
          break;
      }
    };

    ws.onclose = () => {
      if (cancelled) return;
      setPhase((current) => (current === 'closed' ? current : 'closed'));
      setClosedMessage((current) => current || 'Lost the connection to the game server, so the room closed.');
    };
    ws.onerror = () => {
      // onclose follows
    };

    return () => {
      cancelled = true;
      try {
        ws.close();
      } catch {
        // ignore
      }
      if (wsRef.current === ws) wsRef.current = null;
    };
  }, [sessionSeq, showToast]);

  const send = useCallback(
    (message: ClientMessage) => {
      const ws = wsRef.current;
      if (ws && ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
      } else {
        showToast('Not connected to the server. Start a new room.');
      }
    },
    [showToast],
  );

  const newRoom = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Reuse the socket so players are told the host started a new room.
      const message: ClientMessage = { type: 'host:create' };
      ws.send(JSON.stringify(message));
    } else {
      // Socket is gone (e.g. server restarted): open a fresh connection and room.
      setSessionSeq((n) => n + 1);
    }
  }, []);

  if (phase === 'connecting') {
    return (
      <div className="center-screen">
        <div className="card center-card">
          <div className="spinner" />
          <h1 style={{ fontSize: 24, fontWeight: 800 }}>Opening a party room…</h1>
          <p className="muted">Talking to the local game server.</p>
        </div>
      </div>
    );
  }

  if (phase === 'closed') {
    return (
      <>
        <HostClosedScreen
          title="Room closed"
          message={closedMessage || 'The room is no longer available.'}
          actionLabel="Create a new room"
          onAction={newRoom}
        />
        <Toast toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  const roomNow = room;
  if (!roomNow) {
    return (
      <div className="center-screen">
        <div className="card center-card">
          <div className="spinner" />
        </div>
      </div>
    );
  }

  if (phase === 'lobby') {
    return (
      <>
        <HostLobby
          room={roomNow}
          code={code}
          lanUrl={lanUrl}
          joinUrl={joinUrl}
          onSelectGame={(gameId) => send({ type: 'host:selectGame', gameId })}
          onStart={() => send({ type: 'host:start' })}
        />
        <Toast toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  // phase === 'game'
  const selectedGame = roomNow.games.find((g) => g.id === roomNow.selectedGameId) ?? null;
  const connectedCount = roomNow.players.filter((p) => p.connected).length;
  return (
    <>
      <div className="host-page">
        <header className="host-top">
          <div className="brand">
            <div className="brand-mark" aria-hidden>
              🎉
            </div>
            <div>
              <div className="brand-title">{selectedGame?.name ?? 'Party Platform'}</div>
              <div className="brand-sub">
                Room {code} · {lanUrl} · {connectedCount}/{roomNow.players.length} phones online
              </div>
            </div>
          </div>
          <div className="row">
            {gameState?.isOver ? (
              <button className="btn-primary btn-small" type="button" onClick={newRoom}>
                Start a new room
              </button>
            ) : null}
          </div>
        </header>

        {gameState ? (
          roomNow.selectedGameId === 'bluff' ? (
            <BluffHostBoard
              view={gameState.view as never}
              deadline={gameState.deadline}
              offset={gameState.offset}
              onAction={(type, payload) => send({ type: 'host:action', action: { type, payload } })}
            />
          ) : (
            <SignalLostHostBoard
              view={gameState.view as never}
              deadline={gameState.deadline}
              offset={gameState.offset}
              onAction={(type, payload) => send({ type: 'host:action', action: { type, payload } })}
            />
          )
        ) : (
          <div className="card" style={{ marginTop: 22 }}>
            <div className="spinner" />
          </div>
        )}
      </div>
      <Toast toast={toast} onDismiss={dismissToast} />
    </>
  );
}

/* ------------------------------------------------------------------ */
/* Lobby                                                               */
/* ------------------------------------------------------------------ */

function HostLobby({
  room,
  code,
  lanUrl,
  joinUrl,
  onSelectGame,
  onStart,
}: {
  room: LobbyRoom;
  code: string;
  lanUrl: string;
  joinUrl: string;
  onSelectGame: (gameId: string) => void;
  onStart: () => void;
}) {
  const [qr, setQr] = useState<string | null>(null);
  const [qrFailed, setQrFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setQr(null);
    setQrFailed(false);
    if (!joinUrl) return;
    QRCode.toDataURL(joinUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 420,
      color: { dark: '#0b1220ff', light: '#ffffffff' },
    })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {
        if (!cancelled) setQrFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [joinUrl]);

  const selected = room.games.find((g) => g.id === room.selectedGameId) ?? null;
  const count = room.players.length;
  const connected = room.players.filter((p) => p.connected).length;
  const maxCapacity = room.games.reduce((max, g) => Math.max(max, g.maxPlayers), 0);

  let startHint: string;
  if (!selected) {
    startHint = 'Pick a game above to enable Start.';
  } else if (count < selected.minPlayers) {
    const missing = selected.minPlayers - count;
    startHint = `${selected.name} needs at least ${selected.minPlayers} players — ${missing} more to go.`;
  } else if (count > selected.maxPlayers) {
    startHint = `${selected.name} allows at most ${selected.maxPlayers} players (you have ${count}).`;
  } else {
    startHint = `Ready: ${selected.name} starts with ${count} players.`;
  }
  const canStart = Boolean(selected) && count >= selected!.minPlayers && count <= selected!.maxPlayers;

  return (
    <div className="host-page">
      <header className="host-top">
        <div className="brand">
          <div className="brand-mark" aria-hidden>
            🎉
          </div>
          <div>
            <div className="brand-title">Party Platform</div>
            <div className="brand-sub">Two games, one host screen, everyone’s phone as a controller.</div>
          </div>
        </div>
        <div className="row">
          <span className="pill pill-accent">Room {code}</span>
          <span className="pill pill-muted">Local Wi-Fi only</span>
        </div>
      </header>

      <div className="lobby-grid">
        <section className="card">
          <div className="card-eyebrow">Scan to join</div>
          <h2 className="card-title">Players join on their phones</h2>
          <div className="join-layout">
            <div className="qr-frame">
              {qr ? (
                <img src={qr} alt={`QR code to join room ${code}`} />
              ) : (
                <div className="qr-placeholder">
                  {qrFailed ? 'Could not draw the QR code. Use the URL and room code.' : 'Drawing QR code…'}
                </div>
              )}
            </div>
            <div className="join-info">
              <div>
                <div className="room-code-label">Room code</div>
                <div className="room-code">{code}</div>
              </div>
              <div>
                <div className="room-code-label">Host address (LAN)</div>
                <div className="url-box">{lanUrl}</div>
              </div>
              <div>
                <div className="room-code-label">Or open this link on the phone</div>
                <div className="url-box">{joinUrl}</div>
              </div>
            </div>
          </div>
          <p className="small muted" style={{ marginTop: 16, lineHeight: 1.55 }}>
            No install, no accounts, no internet needed. Phones must be on the same Wi-Fi as this computer.
          </p>
        </section>

        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div>
              <div className="card-eyebrow">Lobby</div>
              <h2 className="card-title">Players ({count})</h2>
            </div>
            <span className="pill pill-muted">
              {connected} online · up to {maxCapacity}
            </span>
          </div>
          {count === 0 ? (
            <div className="empty-lobby">
              Waiting for the first player…
              <br />
              <span className="small">Scan the QR code or enter code {code} at {lanUrl.replace(/^https?:\/\//, '')}/play</span>
            </div>
          ) : (
            <ul className="player-list">
              {room.players.map((player, index) => (
                <li key={player.id} className={`player-chip${player.connected ? '' : ' offline'}`}>
                  <span className="seat-num">{index + 1}</span>
                  <span className="seat-name">{player.name}</span>
                  {!player.connected ? <span className="tiny muted">offline</span> : null}
                  <span
                    className={`online-dot${player.connected ? '' : ' offline'}`}
                    title={player.connected ? 'online' : 'offline — can reconnect'}
                  />
                </li>
              ))}
            </ul>
          )}
          {count > 0 && connected < count ? (
            <p className="small muted" style={{ marginTop: 12 }}>
              Offline seats are kept — players reconnect automatically when their phone comes back.
            </p>
          ) : null}
        </section>
      </div>

      <section className="card" style={{ marginTop: 22 }}>
        <div className="card-eyebrow">Pick a game</div>
        <h2 className="card-title">What are we playing?</h2>
        <div className="game-grid">
          {room.games.map((game) => {
            const isSelected = room.selectedGameId === game.id;
            const enough = count >= game.minPlayers && count <= game.maxPlayers;
            return (
              <button
                key={game.id}
                type="button"
                className={`game-card${isSelected ? ' selected' : ''}`}
                aria-pressed={isSelected}
                disabled={room.status !== 'lobby'}
                onClick={() => onSelectGame(game.id)}
              >
                <div className="row" style={{ justifyContent: 'space-between', width: '100%' }}>
                  <h3>{game.name}</h3>
                  <span className={`pill ${isSelected ? 'pill-accent' : 'pill-muted'}`}>
                    {game.minPlayers}–{game.maxPlayers} players
                  </span>
                </div>
                <p className="game-desc">{game.description}</p>
                <span className={`pill ${enough ? 'pill-ok' : 'pill-warn'}`}>
                  {enough ? `Enough players (${count})` : count < game.minPlayers ? `Needs ${game.minPlayers - count} more` : 'Too many players'}
                </span>
              </button>
            );
          })}
        </div>

        <div className="start-row">
          <button className="btn-primary" type="button" disabled={!canStart} onClick={onStart}>
            Start game ▶
          </button>
          <span className="muted" style={{ fontSize: 15, fontWeight: 600 }}>
            {startHint}
          </span>
        </div>
        <div className="lobby-foot">
          Adding a game to the platform is one folder plus one line in the registry — the lobby picks it up automatically.
        </div>
      </section>
    </div>
  );
}
