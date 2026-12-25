import { useCallback, useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import type { LobbyRoom, ServerMessage, ClientMessage } from '../shared/protocol';
import type { GameOutcome } from '../games/types';
import { useLocale } from '../i18n';
import { BluffHostBoard } from './host/BluffHostBoard';
import { SignalLostHostBoard } from './host/SignalLostHostBoard';
import type { BluffHostView } from '../games/bluff';
import type { SignalHostView } from '../games/signal-lost';
import {
  ColorDot,
  ForwardIcon,
  HostClosedScreen,
  LocaleSwitcher,
  MuteToggle,
  SessionScoreboard,
  Toast,
  useToast,
} from './ui';
import { bluffHostFeedback, signalHostFeedback, useFeedback } from './feedback';

type HostPhase = 'connecting' | 'lobby' | 'game' | 'closed';

interface HostGameState {
  view: unknown;
  deadline: number | null;
  offset: number;
  isOver: GameOutcome | null;
}

export function HostApp() {
  const { locale, t } = useLocale();
  const [sessionSeq, setSessionSeq] = useState(0);
  const [phase, setPhase] = useState<HostPhase>('connecting');
  const [room, setRoom] = useState<LobbyRoom | null>(null);
  const [code, setCode] = useState('');
  const [lanUrl, setLanUrl] = useState('');
  const [joinUrl, setJoinUrl] = useState('');
  const [gameState, setGameState] = useState<HostGameState | null>(null);
  const [closedMessage, setClosedMessage] = useState('');
  const wsRef = useRef<WebSocket | null>(null);
  const localeRef = useRef(locale);
  const { toast, show: showToast, dismiss: dismissToast } = useToast();

  // Live language switch: remember the choice for new sockets and tell the
  // server while connected so it re-sends this host's localized room/view.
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
      const message: ClientMessage = { type: 'host:create', locale: localeRef.current };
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
          // Play again / switch game: the room is back in the lobby.
          if (message.room.status === 'lobby') {
            setGameState(null);
            setPhase((current) => (current === 'game' ? 'lobby' : current));
          }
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
        showToast(t('host.notConnectedToast'));
      }
    },
    [showToast, t],
  );

  const newRoom = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      // Reuse the socket so players are told the host started a new room.
      const message: ClientMessage = { type: 'host:create', locale: localeRef.current };
      ws.send(JSON.stringify(message));
    } else {
      // Socket is gone (e.g. server restarted): open a fresh connection and room.
      setSessionSeq((seq) => seq + 1);
    }
  }, []);

  // Sound/haptics derive purely from the incoming view; reset to null between games.
  const hostFeedbackSnapshot =
    room && gameState
      ? room.selectedGameId === 'bluff'
        ? bluffHostFeedback(gameState.view as BluffHostView)
        : signalHostFeedback(gameState.view as SignalHostView)
      : null;
  useFeedback(hostFeedbackSnapshot);

  if (phase === 'connecting') {
    return (
      <div className="center-screen">
        <div className="card center-card">
          <div className="spinner" />
          <h1 style={{ fontSize: 24, fontWeight: 800 }}>{t('host.openingTitle')}</h1>
          <p className="muted">{t('host.openingSub')}</p>
          <div className="center-tools">
            <LocaleSwitcher />
          </div>
        </div>
      </div>
    );
  }

  if (phase === 'closed') {
    return (
      <>
        <HostClosedScreen
          title={t('host.roomClosedTitle')}
          message={closedMessage || t('closed.connectionLost')}
          actionLabel={t('host.createNewRoom')}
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
          onRemovePlayer={(playerId) => send({ type: 'host:removePlayer', playerId })}
          onSetRevealEjected={(enabled) => send({ type: 'host:setRevealEjected', enabled })}
        />
        <Toast toast={toast} onDismiss={dismissToast} />
      </>
    );
  }

  // phase === 'game'
  const selectedGame = roomNow.games.find((g) => g.id === roomNow.selectedGameId) ?? null;
  const otherGame = roomNow.games.find((g) => g.id !== roomNow.selectedGameId) ?? null;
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
              <div className="brand-title" dir="auto">
                <bdi>{selectedGame?.name ?? t('app.title')}</bdi>
              </div>
              <div className="brand-sub" dir="auto">
                <bdi>
                  {t('host.roomSub', {
                    code,
                    lanUrl,
                    connected: connectedCount,
                    total: roomNow.players.length,
                  })}
                </bdi>
              </div>
            </div>
          </div>
          <div className="row header-actions">
            <MuteToggle />
            <LocaleSwitcher compact />
            {roomNow.selectedGameId === 'signal-lost' ? (
              <RevealToggle
                enabled={roomNow.revealEjected}
                onChange={(enabled) => send({ type: 'host:setRevealEjected', enabled })}
              />
            ) : null}
            {gameState?.isOver ? (
              <>
                <button
                  className="btn-primary btn-small"
                  type="button"
                  onClick={() => send({ type: 'host:playAgain' })}
                >
                  {t('host.playAgain')}
                </button>
                {otherGame ? (
                  <button
                    className="btn-secondary btn-small"
                    type="button"
                    onClick={() => send({ type: 'host:playAgain', gameId: otherGame.id })}
                  >
                    {t('host.switchGame', { game: otherGame.name })}
                  </button>
                ) : null}
                <button className="btn-secondary btn-small" type="button" onClick={newRoom}>
                  {t('host.startNewRoom')}
                </button>
              </>
            ) : null}
          </div>
        </header>

        {gameState ? (
          roomNow.selectedGameId === 'bluff' ? (
            <BluffHostBoard
              view={gameState.view as never}
              deadline={gameState.deadline}
              offset={gameState.offset}
              colors={roomNow.colors}
              session={roomNow.session}
              onAction={(type, payload) => send({ type: 'host:action', action: { type, payload } })}
            />
          ) : (
            <SignalLostHostBoard
              view={gameState.view as never}
              deadline={gameState.deadline}
              offset={gameState.offset}
              colors={roomNow.colors}
              session={roomNow.session}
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

function RevealToggle({
  enabled,
  onChange,
}: {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}) {
  const { t } = useLocale();
  return (
    <label className="toggle-inline">
      <input
        type="checkbox"
        checked={enabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span>{t('host.showRolesToEjected')}</span>
    </label>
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
  onRemovePlayer,
  onSetRevealEjected,
}: {
  room: LobbyRoom;
  code: string;
  lanUrl: string;
  joinUrl: string;
  onSelectGame: (gameId: string) => void;
  onStart: () => void;
  onRemovePlayer: (playerId: string) => void;
  onSetRevealEjected: (enabled: boolean) => void;
}) {
  const { t, n } = useLocale();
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
    startHint = t('host.startHintPick');
  } else if (count < selected.minPlayers) {
    startHint = t('host.startHintNeeds', {
      game: selected.name,
      min: selected.minPlayers,
      missing: selected.minPlayers - count,
    });
  } else if (count > selected.maxPlayers) {
    startHint = t('host.startHintTooMany', {
      game: selected.name,
      max: selected.maxPlayers,
      count,
    });
  } else {
    startHint = t('host.startHintReady', { game: selected.name, count });
  }
  const canStart = Boolean(selected) && count >= selected!.minPlayers && count <= selected!.maxPlayers;
  const hostLabel = lanUrl.replace(/^https?:\/\//, '');

  return (
    <div className="host-page">
      <header className="host-top">
        <div className="brand">
          <div className="brand-mark" aria-hidden>
            🎉
          </div>
          <div>
            <div className="brand-title">{t('app.title')}</div>
            <div className="brand-sub">{t('app.tagline')}</div>
          </div>
        </div>
        <div className="row header-actions">
          <MuteToggle />
          <LocaleSwitcher compact />
          <span className="pill pill-accent">{t('host.roomPill', { code })}</span>
          <span className="pill pill-muted">{t('host.localWifiOnly')}</span>
        </div>
      </header>

      <div className="lobby-grid">
        <section className="card">
          <div className="card-eyebrow">{t('host.scanToJoin')}</div>
          <h2 className="card-title">{t('host.joinOnPhones')}</h2>
          <div className="join-layout">
            <div className="qr-frame">
              {qr ? (
                <img src={qr} alt={t('host.qrAlt', { code })} />
              ) : (
                <div className="qr-placeholder">
                  {qrFailed ? t('host.qrFailed') : t('host.qrDrawing')}
                </div>
              )}
            </div>
            <div className="join-info">
              <div>
                <div className="room-code-label">{t('host.roomCodeLabel')}</div>
                <div className="room-code" dir="ltr">
                  {code}
                </div>
              </div>
              <div>
                <div className="room-code-label">{t('host.hostAddressLabel')}</div>
                <div className="url-box" dir="ltr">
                  {lanUrl}
                </div>
              </div>
              <div>
                <div className="room-code-label">{t('host.openLinkLabel')}</div>
                <div className="url-box" dir="ltr">
                  {joinUrl}
                </div>
              </div>
            </div>
          </div>
          <p className="small muted" style={{ marginTop: 16, lineHeight: 1.55 }}>
            {t('host.noInstall')}
          </p>
        </section>

        <section className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <div>
              <div className="card-eyebrow">{t('host.lobby')}</div>
              <h2 className="card-title">{t('host.playersCount', { count })}</h2>
            </div>
            <span className="pill pill-muted">
              {t('host.onlineUpTo', { connected, max: maxCapacity })}
            </span>
          </div>
          {count === 0 ? (
            <div className="empty-lobby">
              {t('host.waitingFirst')}
              <br />
              <span className="small">
                <bdi>{t('host.scanHint', { code, host: hostLabel })}</bdi>
              </span>
            </div>
          ) : (
            <ul className="player-list">
              {room.players.map((player, index) => (
                <li key={player.id} className={`player-chip${player.connected ? '' : ' offline'}`}>
                  <span className="seat-num">{n(index + 1)}</span>
                  <ColorDot color={room.colors[player.id]} />
                  <span className="seat-name">
                    <bdi>{player.name}</bdi>
                  </span>
                  {!player.connected ? <span className="tiny muted">{t('host.offline')}</span> : null}
                  {!player.connected ? (
                    <button
                      type="button"
                      className="chip-remove"
                      aria-label={t('host.removePlayer', { name: player.name })}
                      title={t('host.removePlayer', { name: player.name })}
                      onClick={() => onRemovePlayer(player.id)}
                    >
                      <span aria-hidden>✕</span>
                    </button>
                  ) : null}
                  <span
                    className={`online-dot${player.connected ? '' : ' offline'}`}
                    title={player.connected ? t('host.online') : t('host.offlineReconnect')}
                  />
                </li>
              ))}
            </ul>
          )}
          {room.waiting.length > 0 ? (
            <div className="waiting-block">
              <p className="small muted" dir="auto">
                <bdi>
                  {t('host.waitingForNext', {
                    names: room.waiting.map((p) => p.name).join(t('common.listSeparator')),
                  })}
                </bdi>
              </p>
              <div className="name-chips">
                {room.waiting.map((player) => (
                  <span key={player.id} className="name-chip">
                    <ColorDot color={room.colors[player.id]} />
                    <bdi>{player.name}</bdi>
                  </span>
                ))}
              </div>
            </div>
          ) : null}
          {count > 0 && connected < count ? (
            <p className="small muted" style={{ marginTop: 12 }}>
              {t('host.offlineKept')}
            </p>
          ) : null}
        </section>
      </div>

      <section className="card" style={{ marginTop: 22 }}>
        <div className="card-eyebrow">{t('host.pickGame')}</div>
        <h2 className="card-title">{t('host.whatPlaying')}</h2>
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
                  <h3 dir="auto">
                    <bdi>{game.name}</bdi>
                  </h3>
                  <span className={`pill ${isSelected ? 'pill-accent' : 'pill-muted'}`}>
                    {t('host.playerRange', { min: game.minPlayers, max: game.maxPlayers })}
                  </span>
                </div>
                <p className="game-desc">{game.description}</p>
                <span className={`pill ${enough ? 'pill-ok' : 'pill-warn'}`}>
                  {enough
                    ? t('host.enoughPlayers', { count })
                    : count < game.minPlayers
                      ? t(
                          game.minPlayers - count === 1 ? 'host.needsMore_one' : 'host.needsMore_other',
                          { count: game.minPlayers - count },
                        )
                      : t('host.tooManyPlayers')}
                </span>
              </button>
            );
          })}
        </div>

        <div className="start-row">
          <button className="btn-primary" type="button" disabled={!canStart} onClick={onStart}>
            {t('host.startGame')} <ForwardIcon />
          </button>
          <span className="muted" style={{ fontSize: 15, fontWeight: 600 }} dir="auto">
            <bdi>{startHint}</bdi>
          </span>
        </div>
        <div className="start-row" style={{ marginTop: 12 }}>
          <RevealToggle enabled={room.revealEjected} onChange={onSetRevealEjected} />
        </div>
        <div className="lobby-foot">{t('host.lobbyFoot')}</div>
      </section>

      {room.session.gamesPlayed > 0 ? (
        <section className="card" style={{ marginTop: 22 }}>
          <SessionScoreboard session={room.session} colors={room.colors} />
        </section>
      ) : null}
    </div>
  );
}
