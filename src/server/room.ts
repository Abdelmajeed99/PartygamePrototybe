import { randomBytes, randomInt } from 'node:crypto';
import { gameSummaries, getGame } from '../games';
import {
  HOST_ID,
  SYSTEM_ID,
  type GameDefinition,
  type GameOutcome,
  type GameSummary,
} from '../games/types';
import { mulberry32 } from '../games/util';
import { normalizeLocale, t, type LocaleCode, type MessageKey, type TranslationParams } from '../i18n';
import type {
  ClientGameAction,
  ClientMessage,
  LobbyPlayer,
  LobbyRoom,
  RoomClosedReason,
  ServerMessage,
} from '../shared/protocol';

export interface Peer {
  send(message: ServerMessage): void;
  close(code?: number, reason?: string): void;
}

export type RoomStatus = 'lobby' | 'playing' | 'ended';

interface RoomPlayer {
  id: string;
  name: string;
  token: string;
  connected: boolean;
  peer: Peer | null;
}

export interface Room {
  code: string;
  hostPeer: Peer;
  players: RoomPlayer[];
  selectedGameId: string | null;
  status: RoomStatus;
  game: GameDefinition<any> | null;
  state: any;
  rng: () => number;
  timer: ReturnType<typeof setTimeout> | null;
  closed: boolean;
}

export interface RoomManagerOptions {
  /** Public base URL of this server, e.g. http://192.168.1.20:3000 */
  lanUrl: string;
  /** Injectable clock so timer behavior is testable. */
  now?: () => number;
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 4;
const NAME_MAX = 16;
const TIMER_CUSHION_MS = 15;

function randomToken(bytes: number): string {
  return randomBytes(bytes).toString('hex');
}

export function normalizeRoomCode(input: unknown): string {
  if (typeof input !== 'string') return '';
  return input
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH);
}

export function sanitizeName(input: unknown): string {
  if (typeof input !== 'string') return '';
  // eslint-disable-next-line no-control-regex
  return input.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseGameAction(value: unknown): ClientGameAction | null {
  if (!isRecord(value)) return null;
  if (typeof value.type !== 'string' || value.type.length === 0 || value.type.length > 64) return null;
  const payload = isRecord(value.payload) ? value.payload : undefined;
  return { type: value.type, payload };
}

function send(peer: Peer, message: ServerMessage): void {
  try {
    peer.send(message);
  } catch {
    // A dead socket must never take the room down; the close handler cleans up.
  }
}

function gameNameKey(gameId: string): MessageKey {
  return `game.${gameId}.name` as MessageKey;
}

function gameNameFor(game: { id: string }, locale: LocaleCode): string {
  return t(locale, gameNameKey(game.id));
}

function closedMessageKey(reason: RoomClosedReason): MessageKey {
  if (reason === 'host_disconnected') return 'closed.hostDisconnected';
  if (reason === 'host_started_new_room') return 'closed.hostStartedNewRoom';
  return 'closed.roomUnavailable';
}

/**
 * Owns every in-memory room. No database, no persistence: when the host
 * disconnects the room is gone. The manager never imports a specific game;
 * it only talks to GameDefinition through the registry.
 *
 * Localization is per connection/peer, never per room: one room can mix
 * Arabic and English clients at the same time. Each peer's locale is learned
 * from host:create / player:join / client:setLocale and used for every
 * lobby snapshot, game view, error and room-closed message sent to that peer.
 */
export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private readonly hostRooms = new Map<Peer, Room>();
  private readonly playerRooms = new Map<Peer, { room: Room; playerId: string }>();
  private readonly peerLocales = new Map<Peer, LocaleCode>();
  private readonly lanUrl: string;
  private readonly now: () => number;
  private readonly games: GameSummary[] = gameSummaries();

  constructor(options: RoomManagerOptions) {
    this.lanUrl = options.lanUrl.replace(/\/+$/, '');
    this.now = options.now ?? (() => Date.now());
  }

  /* ------------------------------------------------------------------ */
  /* Locale bookkeeping                                                  */
  /* ------------------------------------------------------------------ */

  private localeOf(peer: Peer): LocaleCode {
    return this.peerLocales.get(peer) ?? 'en';
  }

  /** Updates the peer's locale when the message carries one; returns the active locale. */
  private applyLocale(peer: Peer, rawLocale: unknown): LocaleCode {
    if (rawLocale === undefined) return this.localeOf(peer);
    const normalized = normalizeLocale(rawLocale);
    this.peerLocales.set(peer, normalized);
    return normalized;
  }

  private sendError(
    peer: Peer,
    code: string,
    key: MessageKey,
    params?: TranslationParams,
  ): void {
    send(peer, { type: 'error', code, message: t(this.localeOf(peer), key, params) });
  }

  /** Called by the transport when a frame is not valid JSON. */
  onMalformedMessage(peer: Peer): void {
    this.sendError(peer, 'BAD_MESSAGE', 'error.malformedMessage');
  }

  /* ------------------------------------------------------------------ */
  /* Socket-facing entry points                                          */
  /* ------------------------------------------------------------------ */

  handleMessage(peer: Peer, raw: unknown): void {
    if (!isRecord(raw) || typeof raw.type !== 'string') {
      this.sendError(peer, 'BAD_MESSAGE', 'error.badRequest');
      return;
    }
    const message = raw as unknown as ClientMessage;
    switch (message.type) {
      case 'host:create':
        this.applyLocale(peer, message.locale);
        if (this.playerRooms.has(peer)) {
          this.sendError(peer, 'BAD_MESSAGE', 'error.alreadyPlayer');
          return;
        }
        this.createRoom(peer);
        return;
      case 'host:selectGame':
        this.withHostRoom(peer, (room) => this.selectGame(room, peer, message.gameId));
        return;
      case 'host:start':
        this.withHostRoom(peer, (room) => this.startGame(room, peer));
        return;
      case 'host:action':
        this.withHostRoom(peer, (room) => {
          const action = parseGameAction(message.action);
          if (!action) {
            this.sendError(peer, 'BAD_MESSAGE', 'error.malformedAction');
            return;
          }
          this.applyGameAction(room, peer, HOST_ID, action.type, action.payload ?? {});
        });
        return;
      case 'player:join':
        this.applyLocale(peer, message.locale);
        this.playerJoin(peer, message);
        return;
      case 'player:action': {
        const membership = this.playerRooms.get(peer);
        if (!membership || membership.room.closed) {
          this.sendError(peer, 'NOT_IN_ROOM', 'error.notInRoomPlayer');
          return;
        }
        const action = parseGameAction(message.action);
        if (!action) {
          this.sendError(peer, 'BAD_MESSAGE', 'error.malformedAction');
          return;
        }
        this.applyGameAction(membership.room, peer, membership.playerId, action.type, action.payload ?? {});
        return;
      }
      case 'client:setLocale':
        this.peerLocales.set(peer, normalizeLocale(message.locale));
        this.resyncPeer(peer);
        return;
      default:
        this.sendError(peer, 'BAD_MESSAGE', 'error.unknownRequest');
    }
  }

  onDisconnect(peer: Peer): void {
    const hostRoom = this.hostRooms.get(peer);
    if (hostRoom) {
      this.closeRoom(hostRoom, 'host_disconnected', false);
      this.peerLocales.delete(peer);
      return;
    }
    this.detachPlayerPeer(peer);
    this.peerLocales.delete(peer);
  }

  /** Tears down every room and timer (used by tests and graceful shutdown). */
  dispose(): void {
    for (const room of [...this.rooms.values()]) {
      if (room.timer) clearTimeout(room.timer);
      room.timer = null;
      room.closed = true;
    }
    this.rooms.clear();
    this.hostRooms.clear();
    this.playerRooms.clear();
    this.peerLocales.clear();
  }

  /** Re-sends the peer's current lobby/game snapshot in its newly chosen locale. */
  private resyncPeer(peer: Peer): void {
    const hostRoom = this.hostRooms.get(peer);
    if (hostRoom && !hostRoom.closed) {
      send(peer, { type: 'room:update', room: this.lobbyRoom(hostRoom, this.localeOf(peer)) });
      if (hostRoom.status !== 'lobby' && hostRoom.game && hostRoom.state !== null) {
        this.sendHostGameView(hostRoom, peer);
      }
      return;
    }
    const membership = this.playerRooms.get(peer);
    if (!membership || membership.room.closed) return;
    const room = membership.room;
    send(peer, { type: 'room:update', room: this.lobbyRoom(room, this.localeOf(peer)) });
    if (room.status !== 'lobby' && room.game && room.state !== null) {
      this.sendPlayerGameView(room, peer, membership.playerId);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Host flow                                                           */
  /* ------------------------------------------------------------------ */

  private withHostRoom(peer: Peer, fn: (room: Room) => void): void {
    const room = this.hostRooms.get(peer);
    if (!room || room.closed) {
      this.sendError(peer, 'NOT_IN_ROOM', 'error.notInRoomHost');
      return;
    }
    fn(room);
  }

  private createRoom(peer: Peer): void {
    const previous = this.hostRooms.get(peer);
    if (previous) {
      this.closeRoom(previous, 'host_started_new_room', false);
    }

    const code = this.generateRoomCode();
    const seed = randomInt(0, 0xffffffff);
    const room: Room = {
      code,
      hostPeer: peer,
      players: [],
      selectedGameId: null,
      status: 'lobby',
      game: null,
      state: null,
      rng: mulberry32(seed),
      timer: null,
      closed: false,
    };
    this.rooms.set(code, room);
    this.hostRooms.set(peer, room);
    send(peer, {
      type: 'room:created',
      code,
      lanUrl: this.lanUrl,
      joinUrl: `${this.lanUrl}/play?code=${code}`,
      room: this.lobbyRoom(room, this.localeOf(peer)),
    });
  }

  private generateRoomCode(): string {
    for (let attempt = 0; attempt < 1000; attempt++) {
      let code = '';
      for (let i = 0; i < CODE_LENGTH; i++) {
        code += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
      }
      if (!this.rooms.has(code)) return code;
    }
    // Practically unreachable (32^4 = 1M codes); still avoid an infinite loop.
    return randomToken(3).toUpperCase().slice(0, CODE_LENGTH);
  }

  private selectGame(room: Room, hostPeer: Peer, gameId: unknown): void {
    if (room.status !== 'lobby') {
      this.sendError(hostPeer, 'ALREADY_STARTED', 'error.alreadyStarted');
      return;
    }
    if (typeof gameId !== 'string') {
      this.sendError(hostPeer, 'UNKNOWN_GAME', 'error.pickGame');
      return;
    }
    const game = getGame(gameId);
    if (!game) {
      this.sendError(hostPeer, 'UNKNOWN_GAME', 'error.unknownGame');
      return;
    }
    room.selectedGameId = game.id;
    this.broadcastLobby(room);
  }

  private startGame(room: Room, hostPeer: Peer): void {
    if (room.status !== 'lobby') {
      this.sendError(hostPeer, 'ALREADY_STARTED', 'error.alreadyStarted');
      return;
    }
    if (!room.selectedGameId) {
      this.sendError(hostPeer, 'NO_GAME_SELECTED', 'error.noGameSelected');
      return;
    }
    const game = getGame(room.selectedGameId);
    if (!game) {
      this.sendError(hostPeer, 'UNKNOWN_GAME', 'error.unknownGame');
      return;
    }
    const count = room.players.length;
    if (count < game.minPlayers || count > game.maxPlayers) {
      this.sendError(hostPeer, 'INVALID_PLAYER_COUNT', 'error.invalidPlayerCount', {
        game: gameNameFor(game, this.localeOf(hostPeer)),
        min: game.minPlayers,
        max: game.maxPlayers,
        count,
      });
      return;
    }

    room.game = game;
    room.status = 'playing';
    const seats = room.players.map((p) => ({ id: p.id, name: p.name }));
    let state = game.create(seats, room.rng);
    state = game.reduce(
      state,
      { playerId: SYSTEM_ID, type: 'BEGIN', payload: { now: this.now() } },
      room.rng,
    );
    room.state = state;
    this.broadcastGame(room);
  }

  /* ------------------------------------------------------------------ */
  /* Player flow                                                         */
  /* ------------------------------------------------------------------ */

  private playerJoin(
    peer: Peer,
    message: Extract<ClientMessage, { type: 'player:join' }>,
  ): void {
    if (this.hostRooms.has(peer)) {
      this.sendError(peer, 'BAD_MESSAGE', 'error.hostCannotJoin');
      return;
    }
    const code = normalizeRoomCode(message.code);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) {
      if (code) {
        this.sendError(peer, 'ROOM_NOT_FOUND', 'error.roomNotFoundCode', { code });
      } else {
        this.sendError(peer, 'ROOM_NOT_FOUND', 'error.roomCodeRequired');
      }
      return;
    }

    // Reconnect: a valid seat token always wins, even after the game has started.
    if (typeof message.token === 'string' && message.token.length > 0) {
      const existing = room.players.find((p) => p.token === message.token);
      if (existing) {
        this.attachPlayer(peer, room, existing);
        return;
      }
    }

    if (room.status !== 'lobby') {
      this.sendError(peer, 'JOIN_AFTER_START', 'error.joinAfterStart');
      return;
    }

    const name = sanitizeName(message.name);
    if (name.length === 0) {
      this.sendError(peer, 'INVALID_NAME', 'error.nameRequired');
      return;
    }
    if (name.length > NAME_MAX) {
      this.sendError(peer, 'INVALID_NAME', 'error.nameTooLong', { max: NAME_MAX });
      return;
    }

    const capacity = this.capacity(room);
    if (room.players.length >= capacity) {
      const selected = room.selectedGameId ? getGame(room.selectedGameId) : undefined;
      if (selected) {
        this.sendError(peer, 'ROOM_FULL', 'error.roomFullGame', {
          game: gameNameFor(selected, this.localeOf(peer)),
          capacity,
        });
      } else {
        this.sendError(peer, 'ROOM_FULL', 'error.roomFull');
      }
      return;
    }

    this.detachPlayerPeer(peer);
    const player: RoomPlayer = {
      id: `p_${randomToken(5)}`,
      name,
      token: randomToken(18),
      connected: true,
      peer,
    };
    room.players.push(player);
    this.playerRooms.set(peer, { room, playerId: player.id });
    send(peer, {
      type: 'player:joined',
      playerId: player.id,
      token: player.token,
      code: room.code,
      room: this.lobbyRoom(room, this.localeOf(peer)),
    });
    this.broadcastLobby(room);
  }

  private attachPlayer(peer: Peer, room: Room, player: RoomPlayer): void {
    // Free the peer if it was bound to a different seat.
    const current = this.playerRooms.get(peer);
    if (current && (current.room !== room || current.playerId !== player.id)) {
      this.detachPlayerPeer(peer);
    }

    const oldPeer = player.peer;
    if (oldPeer && oldPeer !== peer) {
      const oldMembership = this.playerRooms.get(oldPeer);
      if (oldMembership && oldMembership.playerId === player.id) this.playerRooms.delete(oldPeer);
      send(oldPeer, {
        type: 'error',
        code: 'SESSION_REPLACED',
        message: t(this.localeOf(oldPeer), 'error.sessionReplaced'),
      });
      try {
        oldPeer.close(4001, 'session_replaced');
      } catch {
        // ignore
      }
      this.peerLocales.delete(oldPeer);
    }

    player.peer = peer;
    player.connected = true;
    this.playerRooms.set(peer, { room, playerId: player.id });
    send(peer, {
      type: 'player:joined',
      playerId: player.id,
      token: player.token,
      code: room.code,
      room: this.lobbyRoom(room, this.localeOf(peer)),
    });

    if (room.status === 'lobby') {
      this.broadcastLobby(room);
      return;
    }

    // Mid-game or game over: send this seat its own filtered view immediately.
    if (room.game && room.state !== null) {
      this.sendPlayerGameView(room, peer, player.id);
    }
    this.sendLobbyToHost(room);
  }

  private detachPlayerPeer(peer: Peer): void {
    const membership = this.playerRooms.get(peer);
    if (!membership) return;
    this.playerRooms.delete(peer);
    const { room, playerId } = membership;
    if (room.closed) return;
    const player = room.players.find((p) => p.id === playerId);
    if (!player || player.peer !== peer) return;
    player.peer = null;
    player.connected = false;

    if (room.status === 'lobby') {
      this.broadcastLobby(room);
    } else {
      this.sendLobbyToHost(room);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Game engine dispatch and timers                                     */
  /* ------------------------------------------------------------------ */

  private applyGameAction(
    room: Room,
    sender: Peer,
    actorId: string,
    type: string,
    payload: Record<string, unknown>,
  ): void {
    if (room.closed) return;
    if (!room.game || room.state === null || room.status === 'lobby') {
      this.sendError(sender, 'INVALID_ACTION', 'error.noGameRunning');
      return;
    }
    if (room.status === 'ended') {
      this.sendError(sender, 'INVALID_ACTION', 'error.gameAlreadyOver');
      return;
    }
    const now = this.now();
    let next: unknown;
    try {
      next = room.game.reduce(
        room.state,
        { playerId: actorId, type, payload: { ...payload, now } },
        room.rng,
      );
    } catch (error) {
      // Engines are pure and validated; an exception is a bug, not a client error path.
      console.error(`[room ${room.code}] reduce failed for ${type}:`, error);
      this.sendError(sender, 'INVALID_ACTION', 'error.moveNotApplied');
      return;
    }
    if (next === room.state) {
      this.sendError(sender, 'INVALID_ACTION', 'error.moveNotAllowed');
      return;
    }
    room.state = next;
    this.broadcastGame(room);
  }

  private sendHostGameView(room: Room, peer: Peer): void {
    const game = room.game;
    const state = room.state;
    if (!game || state === null) return;
    const locale = this.localeOf(peer);
    send(peer, {
      type: 'game:hostView',
      view: game.hostView(state, locale),
      deadline: game.phaseDeadline?.(state) ?? null,
      serverNow: this.now(),
      isOver: game.isOver(state, locale),
    });
  }

  private sendPlayerGameView(room: Room, peer: Peer, playerId: string): void {
    const game = room.game;
    const state = room.state;
    if (!game || state === null) return;
    const locale = this.localeOf(peer);
    send(peer, {
      type: 'game:view',
      view: game.playerView(state, playerId, locale),
      deadline: game.phaseDeadline?.(state) ?? null,
      serverNow: this.now(),
      isOver: game.isOver(state, locale),
    });
  }

  private broadcastGame(room: Room): void {
    if (room.closed || !room.game) return;
    const game = room.game;
    const state = room.state;
    const over: GameOutcome | null = game.isOver(state);
    if (over) room.status = 'ended';
    const deadline = game.phaseDeadline?.(state) ?? null;
    const serverNow = this.now();

    const hostLocale = this.localeOf(room.hostPeer);
    send(room.hostPeer, {
      type: 'game:hostView',
      view: game.hostView(state, hostLocale),
      deadline,
      serverNow,
      isOver: game.isOver(state, hostLocale),
    });
    for (const player of room.players) {
      if (!player.peer) continue;
      const locale = this.localeOf(player.peer);
      send(player.peer, {
        type: 'game:view',
        view: game.playerView(state, player.id, locale),
        deadline,
        serverNow,
        isOver: game.isOver(state, locale),
      });
    }
    this.scheduleTimer(room, deadline);
  }

  private scheduleTimer(room: Room, deadline: number | null): void {
    if (room.timer) {
      clearTimeout(room.timer);
      room.timer = null;
    }
    if (room.closed || deadline === null || room.status !== 'playing') return;
    const delay = Math.max(0, deadline - this.now()) + TIMER_CUSHION_MS;
    room.timer = setTimeout(() => this.onTimer(room), delay);
  }

  private onTimer(room: Room): void {
    room.timer = null;
    if (room.closed || !room.game || room.status !== 'playing') return;
    const deadline = room.game.phaseDeadline?.(room.state) ?? null;
    if (deadline === null) return;
    const now = this.now();
    if (now < deadline) {
      this.scheduleTimer(room, deadline);
      return;
    }
    const next = room.game.reduce(
      room.state,
      { playerId: SYSTEM_ID, type: 'TIMEOUT', payload: { now } },
      room.rng,
    );
    if (next === room.state) return; // engine declined the transition; never spin
    room.state = next;
    this.broadcastGame(room);
  }

  /* ------------------------------------------------------------------ */
  /* Lobby snapshots and room teardown                                   */
  /* ------------------------------------------------------------------ */

  private lobbyRoom(room: Room, locale: LocaleCode): LobbyRoom {
    return {
      code: room.code,
      status: room.status,
      selectedGameId: room.selectedGameId,
      players: room.players.map<LobbyPlayer>((p) => ({ id: p.id, name: p.name, connected: p.connected })),
      games: gameSummaries(locale),
    };
  }

  private broadcastLobby(room: Room): void {
    if (room.closed) return;
    send(room.hostPeer, { type: 'room:update', room: this.lobbyRoom(room, this.localeOf(room.hostPeer)) });
    for (const player of room.players) {
      if (player.peer) {
        send(player.peer, {
          type: 'room:update',
          room: this.lobbyRoom(room, this.localeOf(player.peer)),
        });
      }
    }
  }

  private sendLobbyToHost(room: Room): void {
    if (room.closed) return;
    send(room.hostPeer, { type: 'room:update', room: this.lobbyRoom(room, this.localeOf(room.hostPeer)) });
  }

  private capacity(room: Room): number {
    const selected = room.selectedGameId ? getGame(room.selectedGameId) : undefined;
    if (selected) return selected.maxPlayers;
    return this.games.reduce((max, g) => Math.max(max, g.maxPlayers), 0);
  }

  private closeRoom(room: Room, reason: RoomClosedReason, notifyHost: boolean): void {
    if (room.closed) return;
    room.closed = true;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    this.rooms.delete(room.code);
    if (this.hostRooms.get(room.hostPeer) === room) this.hostRooms.delete(room.hostPeer);

    const messageKey = closedMessageKey(reason);
    for (const player of room.players) {
      const peer = player.peer;
      player.peer = null;
      player.connected = false;
      if (!peer) continue;
      const membership = this.playerRooms.get(peer);
      if (membership && membership.room === room) this.playerRooms.delete(peer);
      const locale = this.localeOf(peer);
      send(peer, { type: 'room:closed', reason, message: t(locale, messageKey) });
      this.peerLocales.delete(peer);
      try {
        peer.close(4000, reason);
      } catch {
        // ignore
      }
    }
    if (notifyHost) {
      send(room.hostPeer, {
        type: 'room:closed',
        reason,
        message: t(this.localeOf(room.hostPeer), messageKey),
      });
    }
  }
}
