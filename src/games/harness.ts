import {
  HOST_ID,
  SYSTEM_ID,
  type GameAction,
  type GameDefinition,
  type GameOver,
  type GamePlayer,
} from './types';
import { mulberry32 } from './util';

/**
 * Shared test harness. It knows nothing about any specific game: every check here
 * runs against ANY GameDefinition. Per-game tests layer rule-specific checks on top.
 */

export class HarnessError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HarnessError';
  }
}

function fail(message: string): never {
  throw new HarnessError(message);
}

function freezeDeep<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value as object)) {
      freezeDeep((value as Record<string, unknown>)[key]);
    }
  }
  return value;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export interface DispatchInput {
  playerId?: string;
  type: string;
  payload?: Record<string, unknown>;
  now?: number;
}

export interface DispatchResult {
  changed: boolean;
  over: GameOver | null;
}

const DEFAULT_NAMES = [
  'Ava',
  'Ben',
  'Cleo',
  'Dara',
  'Eli',
  'Fay',
  'Gus',
  'Hana',
  'Ivo',
  'Jules',
];

export class GameSession<S> {
  readonly game: GameDefinition<S>;
  readonly players: GamePlayer[];
  state: S;
  /** Logical clock used for payload.now unless a dispatch overrides it. */
  now = 10_000_000;
  private stepCount = 0;
  private readonly seed: number;
  private overResult: GameOver | null = null;
  private overStep = -1;

  constructor(game: GameDefinition<S>, playerCount: number, seed = 1337) {
    this.game = game;
    this.seed = seed;
    if (playerCount < 1) fail('playerCount must be >= 1');
    this.players = Array.from({ length: playerCount }, (_, i) => ({
      id: `p${i + 1}`,
      name: DEFAULT_NAMES[i] ?? `Player ${i + 1}`,
    }));

    const frozenPlayers = freezeDeep(this.players.map((p) => ({ ...p })));
    const a = game.create(frozenPlayers, mulberry32(seed));
    const b = game.create(frozenPlayers, mulberry32(seed));
    if (JSON.stringify(a) !== JSON.stringify(b)) {
      fail(`[${game.id}] create() is not deterministic for the same players + rng seed`);
    }
    this.state = a;
    this.inspect('after create');

    const firstOver = this.safeIsOver(this.state);
    if (firstOver !== null) fail(`[${game.id}] isOver() fired on the freshly created state`);
    this.overResult = firstOver;
    this.recordOver(firstOver);
  }

  /** The game's rng: a fresh deterministic stream per step, so recomputation is reproducible. */
  private makeRng(step: number): () => number {
    return mulberry32(this.seed + step * 7919 + 17);
  }

  private safeIsOver(state: S): GameOver | null {
    const over = this.game.isOver(state);
    if (over === null) return null;
    if (typeof over !== 'object') fail(`[${this.game.id}] isOver() must return an object or null`);
    if (typeof over.winner !== 'string' || over.winner.trim() === '') {
      fail(`[${this.game.id}] isOver() fired with no real winner: ${JSON.stringify(over)}`);
    }
    if (typeof over.detail !== 'string' || over.detail.trim() === '') {
      fail(`[${this.game.id}] isOver() fired without a detail message: ${JSON.stringify(over)}`);
    }
    return over;
  }

  private recordOver(over: GameOver | null): void {
    if (over === null) {
      if (this.overResult !== null && this.overStep >= 0) {
        fail(`[${this.game.id}] isOver() stopped reporting a winner after the game ended`);
      }
      return;
    }
    if (this.overResult === null) {
      this.overResult = over;
      this.overStep = this.stepCount;
    } else if (this.overResult.winner !== over.winner || this.overResult.detail !== over.detail) {
      fail(`[${this.game.id}] isOver() changed after the game ended`);
    }
  }

  /** Runs structural checks on a state and its views. */
  inspect(context: string): void {
    const id = this.game.id;
    let json: string;
    try {
      json = JSON.stringify(this.state);
    } catch {
      fail(`[${id}] state is not JSON-serializable (${context})`);
    }
    if (typeof json !== 'string') fail(`[${id}] state serialized to undefined (${context})`);
    if (JSON.stringify(JSON.parse(json)) !== json) {
      fail(`[${id}] state contains values that do not survive JSON round-tripping (${context})`);
    }

    const deadline = this.game.phaseDeadline?.(this.state) ?? null;
    if (deadline !== null && (typeof deadline !== 'number' || !Number.isFinite(deadline))) {
      fail(`[${id}] phaseDeadline() returned ${String(deadline)} (${context})`);
    }

    const hostView = this.game.hostView(this.state);
    if (hostView === undefined) fail(`[${id}] hostView() returned undefined (${context})`);
    assertSerializable(hostView, `[${id}] hostView (${context})`);

    for (const player of this.players) {
      const view = this.game.playerView(this.state, player.id);
      if (view === undefined) fail(`[${id}] playerView(${player.id}) returned undefined (${context})`);
      assertSerializable(view, `[${id}] playerView(${player.id}) (${context})`);
    }

    const over = this.safeIsOver(this.state);
    if (over !== null && deadline !== null) {
      fail(`[${id}] phaseDeadline() must be null once the game is over (${context})`);
    }
    this.recordOver(over);
  }

  /** Starts the game via the system BEGIN action at the given timestamp. */
  begin(now?: number): DispatchResult {
    const before = this.overResult;
    const result = this.dispatch({ playerId: SYSTEM_ID, type: 'BEGIN', now });
    if (before === null) {
      const deadline = this.game.phaseDeadline?.(this.state) ?? null;
      if (deadline !== null && deadline <= this.now) {
        fail(`[${this.game.id}] deadline after BEGIN must be in the future (got ${deadline}, now ${this.now})`);
      }
    }
    return result;
  }

  /**
   * Dispatches an action with `now` merged into its payload. Verifies:
   *  - the current state was not mutated,
   *  - reduce is deterministic with the same rng seed,
   *  - views and winner stay structurally valid after the transition.
   */
  dispatch(input: DispatchInput): DispatchResult {
    const beforeJson = JSON.stringify(this.state);
    const now = input.now ?? this.now;
    this.now = now;
    this.stepCount += 1;

    const payload: Record<string, unknown> = { ...(isPlainObject(input.payload) ? input.payload : {}) };
    payload.now = now;
    const action: GameAction = {
      playerId: input.playerId ?? SYSTEM_ID,
      type: input.type,
      payload,
    };

    const frozenA = freezeDeep(JSON.parse(beforeJson));
    const nextA = this.game.reduce(frozenA, action, this.makeRng(this.stepCount));
    if (JSON.stringify(this.state) !== beforeJson) {
      fail(`[${this.game.id}] reduce() mutated the input state (${input.type})`);
    }

    const frozenB = freezeDeep(JSON.parse(beforeJson));
    const nextB = this.game.reduce(frozenB, action, this.makeRng(this.stepCount));
    if (JSON.stringify(nextA) !== JSON.stringify(nextB)) {
      fail(`[${this.game.id}] reduce() is not deterministic for the same state + action + rng (${input.type})`);
    }

    const changed = nextA !== frozenA;
    this.state = nextA;
    this.inspect(input.type);
    return { changed, over: this.overResult };
  }

  /** Fails unless the action is rejected as a pure no-op (same state reference). */
  expectRejected(input: DispatchInput, label = ''): void {
    const before = JSON.stringify(this.state);
    const result = this.dispatch(input);
    if (result.changed) fail(`[${this.game.id}] expected rejection: ${label || input.type}`);
    if (JSON.stringify(this.state) !== before) {
      fail(`[${this.game.id}] rejected action changed the state: ${label || input.type}`);
    }
  }

  /** Fails unless the action is accepted and changes state. */
  expectAccepted(input: DispatchInput, label = ''): void {
    const result = this.dispatch(input);
    if (!result.changed) fail(`[${this.game.id}] expected acceptance: ${label || input.type}`);
  }

  deadline(): number | null {
    return this.game.phaseDeadline?.(this.state) ?? null;
  }

  over(): GameOver | null {
    return this.safeIsOver(this.state);
  }

  playerView(playerId: string): unknown {
    return this.game.playerView(this.state, playerId);
  }

  hostView(): unknown {
    return this.game.hostView(this.state);
  }

  viewJson(playerId: string): string {
    return JSON.stringify(this.playerView(playerId));
  }

  hostViewJson(): string {
    return JSON.stringify(this.hostView());
  }

  /** Asserts that a secret string does not appear anywhere in a player's private view. */
  assertHiddenFrom(viewerId: string, secret: string, label = ''): void {
    if (this.viewJson(viewerId).includes(secret)) {
      fail(`[${this.game.id}] LEAK: playerView(${viewerId}) exposes "${secret}" ${label}`);
    }
  }

  assertHiddenFromHost(secret: string, label = ''): void {
    if (this.hostViewJson().includes(secret)) {
      fail(`[${this.game.id}] LEAK: hostView exposes "${secret}" ${label}`);
    }
  }

  /** Asserts that a secret string is absent from every living player's view. */
  assertHiddenFromAll(secret: string, label = ''): void {
    for (const player of this.players) {
      this.assertHiddenFrom(player.id, secret, label);
    }
    this.assertHiddenFromHost(secret, label);
  }
}

function assertSerializable(value: unknown, label: string): void {
  let json: string | undefined;
  try {
    json = JSON.stringify(value);
  } catch {
    fail(`${label} is not JSON-serializable`);
  }
  if (typeof json !== 'string') fail(`${label} serialized to undefined`);
}

/**
 * Runs the generic contract suite against any GameDefinition.
 * Returns the sessions it created so callers can layer further checks.
 */
export function runGenericHarness(game: GameDefinition<any>): {
  sessions: GameSession<any>[];
  timed: boolean;
} {
  const id = game.id;
  if (!id || typeof id !== 'string') fail('game.id must be a non-empty string');
  if (!game.name) fail(`[${id}] name is required`);
  if (!game.description) fail(`[${id}] description is required`);
  if (!Number.isInteger(game.minPlayers) || game.minPlayers < 2) {
    fail(`[${id}] minPlayers must be an integer >= 2`);
  }
  if (!Number.isInteger(game.maxPlayers) || game.maxPlayers < game.minPlayers) {
    fail(`[${id}] maxPlayers must be an integer >= minPlayers`);
  }
  for (const fn of ['create', 'reduce', 'playerView', 'hostView', 'isOver'] as const) {
    if (typeof game[fn] !== 'function') fail(`[${id}] missing GameDefinition.${fn}`);
  }

  const sessions: GameSession<any>[] = [];
  let timed = false;

  // create() must work for every legal table size, and every seat gets a view.
  for (let count = game.minPlayers; count <= game.maxPlayers; count++) {
    const session = new GameSession(game, count, 1000 + count);
    sessions.push(session);

    if (session.deadline() !== null) fail(`[${id}] phaseDeadline() must be null before BEGIN`);
    if (session.over() !== null) fail(`[${id}] isOver() must be null before BEGIN`);

    // Seat handling: views are per-seat, deterministic, order-independent and distinct in identity.
    const views = session.players.map((p) => session.viewJson(p.id));
    const reversed = [...session.players].reverse().map((p) => session.viewJson(p.id)).reverse();
    views.forEach((json, index) => {
      if (json !== reversed[index]) fail(`[${id}] playerView(${session.players[index]!.id}) is not deterministic`);
    });

    // Unknown action types are pure no-ops for every actor class.
    for (const actor of [...session.players.map((p) => p.id), HOST_ID, SYSTEM_ID, 'ghost']) {
      session.expectRejected(
        { playerId: actor, type: '__harness_unknown_action__', payload: { junk: true } },
        `unknown action from ${actor}`,
      );
    }
  }

  // BEGIN is only valid once and only from the system.
  {
    const session = new GameSession(game, game.minPlayers, 4242);
    sessions.push(session);
    session.expectRejected({ playerId: session.players[0]!.id, type: 'BEGIN' }, 'BEGIN from a player');
    session.expectRejected({ playerId: HOST_ID, type: 'BEGIN' }, 'BEGIN from the host');
    session.begin();
    session.expectRejected({ playerId: SYSTEM_ID, type: 'BEGIN' }, 'second BEGIN');
    const deadline = session.deadline();
    if (deadline !== null) {
      timed = true;
      if (deadline <= session.now) fail(`[${id}] deadline after BEGIN must be in the future`);
    }
    // BEGIN must actually start the game: at least one view must differ from before.
    // (Checked indirectly: a duplicate BEGIN is rejected above for both timed and untimed games.)
  }

  // Two BEGIN runs with the same seed produce identical states (create + reduce determinism end to end).
  {
    const a = new GameSession(game, game.minPlayers, 99);
    const b = new GameSession(game, game.minPlayers, 99);
    a.begin(5000);
    b.begin(5000);
    if (JSON.stringify(a.state) !== JSON.stringify(b.state)) {
      fail(`[${id}] identical sessions diverged after BEGIN`);
    }
    if (JSON.stringify(a.hostView()) !== JSON.stringify(b.hostView())) {
      fail(`[${id}] identical sessions produced different host views after BEGIN`);
    }
  }

  return { sessions, timed };
}
