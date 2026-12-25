/**
 * The plugin contract. Every game in the platform implements GameDefinition.
 *
 * Purity rules for create / reduce:
 *  - No I/O, no Date.now(), no Math.random(), no hidden module state.
 *  - Randomness arrives through `rng` (a function returning [0, 1)).
 *  - Time arrives through `action.payload.now` (a millisecond timestamp). The server
 *    merges `now` into the payload of every action it dispatches, including the
 *    system actions BEGIN and TIMEOUT. Tests pass `now` explicitly.
 *  - Invalid actions return the SAME state object (identity) and change nothing.
 *
 * Lifecycle driven by the server:
 *   create(players, rng)                              -> initial, un-started state
 *   reduce(state, { playerId: SYSTEM_ID, type: 'BEGIN', payload: { now } }, rng)
 *   ...player intents / host intents / TIMEOUT actions...
 *   isOver(state)                                     -> null until a real winner exists
 */

export interface GamePlayer {
  id: string;
  name: string;
}

import type { LocaleCode } from '../i18n';

/** Extra per-room options passed alongside a view; engines may ignore them. */
export interface GameViewOptions {
  /** Signal Lost: show hidden roles to ejected spectators before game over. */
  revealEjected?: boolean;
}

export interface GameAction {
  /** Player id for player intents, HOST_ID for host intents, SYSTEM_ID for engine lifecycle. */
  playerId: string;
  type: string;
  payload?: unknown;
}

export interface GameOver {
  /** A real winner: a player id for player-won games, or a team id such as "crew". Never empty. */
  winner: string;
  /** Human-readable summary shown on the host board and on phones. */
  detail: string;
}

/** Wire-friendly name for the terminal result returned by isOver(). */
export type GameOutcome = GameOver;

export interface GameDefinition<State = any> {
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
  /** Pure initial state. The game is not running until the BEGIN action arrives. */
  create(players: GamePlayer[], rng: () => number): State;
  /** Pure transition. Must return the same state reference for any invalid action. */
  reduce(state: State, action: GameAction, rng: () => number): State;
  /** Private view for one player. Must never contain another player's secret information. */
  playerView(state: State, playerId: string, locale?: LocaleCode, options?: GameViewOptions): unknown;
  /** Shared screen view. Must never contain hidden information. */
  hostView(state: State, locale?: LocaleCode): unknown;
  /** Pure. Returns null until the game has a winner. */
  isOver(state: State, locale?: LocaleCode): GameOver | null;
  /** Optional pure attribution of a team outcome to the winning player ids. */
  winningPlayerIds?(state: State, outcome: GameOutcome): string[];
  /** Absolute ms timestamp at which the current phase times out, or null when untimed. */
  phaseDeadline?(state: State): number | null;
}

export interface GameSummary {
  id: string;
  name: string;
  description: string;
  minPlayers: number;
  maxPlayers: number;
}

export const SYSTEM_ID = '__system__';
export const HOST_ID = '__host__';
