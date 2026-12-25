import type { GameOutcome, GameSummary } from '../games/types';

/** Wire protocol shared by the server and the browser clients. */

export interface LobbyPlayer {
  id: string;
  name: string;
  connected: boolean;
}

export interface SessionPlayerScore {
  playerId: string;
  name: string;
  wins: number;
  gamesPlayed: number;
}

export interface SessionScoreboard {
  /** Completed games in this room since it was created. */
  gamesPlayed: number;
  players: SessionPlayerScore[];
}

export interface LobbyRoom {
  code: string;
  status: 'lobby' | 'playing' | 'ended';
  selectedGameId: string | null;
  players: LobbyPlayer[];
  games: GameSummary[];
  /** Fixed per-seat colour assigned on join, keyed by player id (seated and waiting). */
  colors: Record<string, string>;
  /** Late arrivals waiting for the current game to finish before taking a seat. */
  waiting: LobbyPlayer[];
  /** Host toggle (Signal Lost): whether ejected players see hidden roles before game over. */
  revealEjected: boolean;
  /** Wins / games played across every completed game in this room. */
  session: SessionScoreboard;
}

export interface ClientGameAction {
  type: string;
  payload?: Record<string, unknown>;
}

export type ClientMessage =
  | { type: 'host:create'; locale?: string }
  | { type: 'host:selectGame'; gameId: string }
  | { type: 'host:start' }
  | { type: 'host:playAgain'; gameId?: string }
  | { type: 'host:removePlayer'; playerId: string }
  | { type: 'host:setRevealEjected'; enabled: boolean }
  | { type: 'host:action'; action: ClientGameAction }
  | { type: 'player:join'; code: string; name?: string; token?: string; locale?: string; wait?: boolean }
  | { type: 'player:action'; action: ClientGameAction }
  | { type: 'client:setLocale'; locale: string };

export type RoomClosedReason = 'host_disconnected' | 'host_started_new_room' | 'room_closed';

export type ServerMessage =
  | {
      type: 'room:created';
      code: string;
      lanUrl: string;
      joinUrl: string;
      room: LobbyRoom;
    }
  | { type: 'room:update'; room: LobbyRoom }
  | { type: 'player:joined'; playerId: string; token: string; code: string; room: LobbyRoom }
  | {
      type: 'game:hostView';
      view: unknown;
      deadline: number | null;
      serverNow: number;
      isOver: GameOutcome | null;
    }
  | {
      type: 'game:view';
      view: unknown;
      deadline: number | null;
      serverNow: number;
      isOver: GameOutcome | null;
    }
  | { type: 'room:closed'; reason: RoomClosedReason; message: string }
  | { type: 'error'; code: string; message: string };

export type ErrorMessage = Extract<ServerMessage, { type: 'error' }>;
export type RoomClosedMessage = Extract<ServerMessage, { type: 'room:closed' }>;
export type GameViewMessage = Extract<ServerMessage, { type: 'game:view' }>;
export type GameHostViewMessage = Extract<ServerMessage, { type: 'game:hostView' }>;
export type RoomCreatedMessage = Extract<ServerMessage, { type: 'room:created' }>;
export type PlayerJoinedMessage = Extract<ServerMessage, { type: 'player:joined' }>;
export type RoomUpdateMessage = Extract<ServerMessage, { type: 'room:update' }>;
