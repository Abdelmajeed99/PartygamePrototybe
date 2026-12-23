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

function sendError(peer: Peer, code: string, message: string): void {
  send(peer, { type: 'error', code, message });
}

/**
 * Owns every in-memory room. No database, no persistence: when the host
 * disconnects the room is gone. The manager never imports a specific game;
 * it only talks to GameDefinition through the registry.
 */
export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private readonly hostRooms = new Map<Peer, Room>();
  private readonly playerRooms = new Map<Peer, { room: Room; playerId: string }>();
  private readonly lanUrl: string;
  private readonly now: () => number;
  private readonly games: GameSummary[] = gameSummaries();

  constructor(options: RoomManagerOptions) {
    this.lanUrl = options.lanUrl.replace(/\/+$/, '');
    this.now = options.now ?? (() => Date.now());
  }

  /* ------------------------------------------------------------------ */
  /* Socket-facing entry points                                          */
  /* ------------------------------------------------------------------ */

  handleMessage(peer: Peer, raw: unknown): void {
    if (!isRecord(raw) || typeof raw.type !== 'string') {
      sendError(peer, 'BAD_MESSAGE', 'Malformed request.');
      return;
    }
    const message = raw as unknown as ClientMessage;
    switch (message.type) {
      case 'host:create':
        if (this.playerRooms.has(peer)) {
          sendError(peer, 'BAD_MESSAGE', 'This connection already joined as a player.');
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
            sendError(peer, 'BAD_MESSAGE', 'Malformed action.');
            return;
          }
          this.applyGameAction(room, peer, HOST_ID, action.type, action.payload ?? {});
        });
        return;
      case 'player:join':
        this.playerJoin(peer, message);
        return;
      case 'player:action': {
        const membership = this.playerRooms.get(peer);
        if (!membership || membership.room.closed) {
          sendError(peer, 'NOT_IN_ROOM', 'Join a room before sending moves.');
          return;
        }
        const action = parseGameAction(message.action);
        if (!action) {
          sendError(peer, 'BAD_MESSAGE', 'Malformed action.');
          return;
        }
        this.applyGameAction(membership.room, peer, membership.playerId, action.type, action.payload ?? {});
        return;
      }
      default:
        sendError(peer, 'BAD_MESSAGE', 'Unknown request type.');
    }
  }

  onDisconnect(peer: Peer): void {
    const hostRoom = this.hostRooms.get(peer);
    if (hostRoom) {
      this.closeRoom(hostRoom, 'host_disconnected', 'The host disconnected, so the room closed.', false);
      return;
    }
    this.detachPlayerPeer(peer);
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
  }

  /* ------------------------------------------------------------------ */
  /* Host flow                                                           */
  /* ------------------------------------------------------------------ */

  private withHostRoom(peer: Peer, fn: (room: Room) => void): void {
    const room = this.hostRooms.get(peer);
    if (!room || room.closed) {
      sendError(peer, 'NOT_IN_ROOM', 'Host a room first.');
      return;
    }
    fn(room);
  }

  private createRoom(peer: Peer): void {
    const previous = this.hostRooms.get(peer);
    if (previous) {
      this.closeRoom(previous, 'host_started_new_room', 'The host started a new room.', false);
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
      room: this.lobbyRoom(room),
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
      sendError(hostPeer, 'ALREADY_STARTED', 'The game has already started.');
      return;
    }
    if (typeof gameId !== 'string') {
      sendError(hostPeer, 'UNKNOWN_GAME', 'Pick a game from the list.');
      return;
    }
    const game = getGame(gameId);
    if (!game) {
      sendError(hostPeer, 'UNKNOWN_GAME', 'That game is not registered.');
      return;
    }
    room.selectedGameId = game.id;
    this.broadcastLobby(room);
  }

  private startGame(room: Room, hostPeer: Peer): void {
    if (room.status !== 'lobby') {
      sendError(hostPeer, 'ALREADY_STARTED', 'The game has already started.');
      return;
    }
    if (!room.selectedGameId) {
      sendError(hostPeer, 'NO_GAME_SELECTED', 'Pick a game before starting.');
      return;
    }
    const game = getGame(room.selectedGameId);
    if (!game) {
      sendError(hostPeer, 'UNKNOWN_GAME', 'That game is not registered.');
      return;
    }
    const count = room.players.length;
    if (count < game.minPlayers || count > game.maxPlayers) {
      sendError(
        hostPeer,
        'INVALID_PLAYER_COUNT',
        `${game.name} needs ${game.minPlayers}\u2013${game.maxPlayers} players (you have ${count}).`,
      );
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
      sendError(peer, 'BAD_MESSAGE', 'Host connections cannot join as players.');
      return;
    }
    const code = normalizeRoomCode(message.code);
    const room = code ? this.rooms.get(code) : undefined;
    if (!room) {
      sendError(
        peer,
        'ROOM_NOT_FOUND',
        code ? `No room with code ${code}. Check the code on the host screen.` : 'Enter the room code.',
      );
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
      sendError(peer, 'JOIN_AFTER_START', 'That game is already in progress, so you can\u2019t join as a new player.');
      return;
    }

    const name = sanitizeName(message.name);
    if (name.length === 0) {
      sendError(peer, 'INVALID_NAME', 'Enter a name to join.');
      return;
    }
    if (name.length > NAME_MAX) {
      sendError(peer, 'INVALID_NAME', `Names can be at most ${NAME_MAX} characters.`);
      return;
    }

    const capacity = this.capacity(room);
    if (room.players.length >= capacity) {
      const selected = room.selectedGameId ? getGame(room.selectedGameId) : undefined;
      sendError(
        peer,
        'ROOM_FULL',
        selected ? `This room is full: ${selected.name} allows at most ${capacity} players.` : 'This room is full.',
      );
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
      room: this.lobbyRoom(room),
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
      send(oldPeer, { type: 'error', code: 'SESSION_REPLACED', message: 'This seat reconnected from another tab.' });
      try {
        oldPeer.close(4001, 'session_replaced');
      } catch {
        // ignore
      }
    }

    player.peer = peer;
    player.connected = true;
    this.playerRooms.set(peer, { room, playerId: player.id });
    send(peer, {
      type: 'player:joined',
      playerId: player.id,
      token: player.token,
      code: room.code,
      room: this.lobbyRoom(room),
    });

    if (room.status === 'lobby') {
      this.broadcastLobby(room);
      return;
    }

    // Mid-game or game over: send this seat its own filtered view immediately.
    if (room.game && room.state !== null) {
      const over = room.game.isOver(room.state);
      const deadline = room.game.phaseDeadline?.(room.state) ?? null;
      send(peer, {
        type: 'game:view',
        view: room.game.playerView(room.state, player.id),
        deadline,
        serverNow: this.now(),
        isOver: over,
      });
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
      sendError(sender, 'INVALID_ACTION', 'No game is running yet.');
      return;
    }
    if (room.status === 'ended') {
      sendError(sender, 'INVALID_ACTION', 'The game is already over.');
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
      sendError(sender, 'INVALID_ACTION', 'That move could not be applied.');
      return;
    }
    if (next === room.state) {
      sendError(sender, 'INVALID_ACTION', 'That move isn\u2019t allowed right now.');
      return;
    }
    room.state = next;
    this.broadcastGame(room);
  }

  private broadcastGame(room: Room): void {
    if (room.closed || !room.game) return;
    const game = room.game;
    const state = room.state;
    const over: GameOutcome | null = game.isOver(state);
    if (over) room.status = 'ended';
    const deadline = game.phaseDeadline?.(state) ?? null;
    const serverNow = this.now();

    send(room.hostPeer, {
      type: 'game:hostView',
      view: game.hostView(state),
      deadline,
      serverNow,
      isOver: over,
    });
    for (const player of room.players) {
      if (!player.peer) continue;
      send(player.peer, {
        type: 'game:view',
        view: game.playerView(state, player.id),
        deadline,
        serverNow,
        isOver: over,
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

  private lobbyRoom(room: Room): LobbyRoom {
    return {
      code: room.code,
      status: room.status,
      selectedGameId: room.selectedGameId,
      players: room.players.map<LobbyPlayer>((p) => ({ id: p.id, name: p.name, connected: p.connected })),
      games: this.games,
    };
  }

  private broadcastLobby(room: Room): void {
    if (room.closed) return;
    const snapshot = this.lobbyRoom(room);
    send(room.hostPeer, { type: 'room:update', room: snapshot });
    for (const player of room.players) {
      if (player.peer) send(player.peer, { type: 'room:update', room: snapshot });
    }
  }

  private sendLobbyToHost(room: Room): void {
    if (room.closed) return;
    send(room.hostPeer, { type: 'room:update', room: this.lobbyRoom(room) });
  }

  private capacity(room: Room): number {
    const selected = room.selectedGameId ? getGame(room.selectedGameId) : undefined;
    if (selected) return selected.maxPlayers;
    return this.games.reduce((max, g) => Math.max(max, g.maxPlayers), 0);
  }

  private closeRoom(room: Room, reason: RoomClosedReason, message: string, notifyHost: boolean): void {
    if (room.closed) return;
    room.closed = true;
    if (room.timer) clearTimeout(room.timer);
    room.timer = null;
    this.rooms.delete(room.code);
    if (this.hostRooms.get(room.hostPeer) === room) this.hostRooms.delete(room.hostPeer);

    for (const player of room.players) {
      const peer = player.peer;
      player.peer = null;
      player.connected = false;
      if (!peer) continue;
      const membership = this.playerRooms.get(peer);
      if (membership && membership.room === room) this.playerRooms.delete(peer);
      send(peer, { type: 'room:closed', reason, message });
      try {
        peer.close(4000, reason);
      } catch {
        // ignore
      }
    }
    if (notifyHost) send(room.hostPeer, { type: 'room:closed', reason, message });
  }
}
