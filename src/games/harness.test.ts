import { describe, expect, it } from 'vitest';
import { gameSummaries, games, getGame } from './index';
import { GameSession, runGenericHarness } from './harness';

describe('game registry', () => {
  it('registers the shipped games with unique ids and complete metadata', () => {
    expect(games.map((g) => g.id)).toEqual(['signal-lost', 'bluff']);
    expect(new Set(games.map((g) => g.id)).size).toBe(games.length);
    for (const game of games) {
      expect(game.name.length).toBeGreaterThan(0);
      expect(game.description.length).toBeGreaterThan(20);
      expect(game.minPlayers).toBeGreaterThanOrEqual(2);
      expect(game.maxPlayers).toBeGreaterThanOrEqual(game.minPlayers);
    }
    expect(getGame('signal-lost')?.minPlayers).toBe(5);
    expect(getGame('signal-lost')?.maxPlayers).toBe(10);
    expect(getGame('bluff')?.minPlayers).toBe(3);
    expect(getGame('bluff')?.maxPlayers).toBe(10);
    expect(getGame('nope')).toBeUndefined();

    const summaries = gameSummaries();
    expect(summaries).toHaveLength(games.length);
    expect(summaries[0]).toEqual({
      id: 'signal-lost',
      name: 'Signal Lost',
      description: games[0]!.description,
      minPlayers: 5,
      maxPlayers: 10,
    });
  });
});

describe.each(games.map((game) => [game.name, game] as const))('shared harness — %s', (_name, game) => {
  it('passes the generic contract suite (seats, purity, determinism, winner sanity)', () => {
    const { sessions } = runGenericHarness(game);
    expect(sessions.length).toBeGreaterThanOrEqual(game.maxPlayers - game.minPlayers + 2);
  });

  it('keeps every player view JSON-serializable and seat-stable after BEGIN', () => {
    const session = new GameSession(game, game.minPlayers, 2024);
    session.begin();
    for (const player of session.players) {
      const a = session.viewJson(player.id);
      const b = session.viewJson(player.id);
      expect(a).toBe(b);
      expect(() => JSON.parse(a)).not.toThrow();
    }
    expect(() => JSON.parse(session.hostViewJson())).not.toThrow();
  });
});

describe('shared harness — runner catches broken games', () => {
  it('rejects a game whose isOver fires without a real winner', () => {
    const broken = {
      ...games[0]!,
      isOver: () => ({ winner: '', detail: 'nobody' }),
    };
    expect(() => runGenericHarness(broken)).toThrow(/real winner/i);
  });

  it('rejects a game whose create is non-deterministic', () => {
    let n = 0;
    const broken = {
      ...games[0]!,
      create: (players: { id: string; name: string }[], rng: () => number) => {
        const state = games[0]!.create(players, rng);
        return { ...state, noise: n++ };
      },
    };
    expect(() => runGenericHarness(broken)).toThrow(/deterministic/i);
  });

  it('rejects a game whose reduce mutates its input state', () => {
    const broken = {
      ...games[0]!,
      reduce: (state: Record<string, unknown>, action: { playerId: string; type: string; payload?: unknown }, rng: () => number) => {
        (state as { mutated?: boolean }).mutated = true;
        return games[0]!.reduce(state, action, rng);
      },
    };
    expect(() => runGenericHarness(broken)).toThrow();
  });
});
