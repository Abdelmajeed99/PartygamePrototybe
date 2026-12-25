import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import type { BluffState } from '../games/bluff';
import {
  SIGNAL_NIGHT_MS,
  type SignalLostState,
  type SignalPlayerView,
} from '../games/signal-lost';
import type { ServerMessage } from '../shared/protocol';
import { RoomManager, SEAT_COLORS, type Peer, type Room } from './room';

type Msg<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

class FakePeer implements Peer {
  messages: ServerMessage[] = [];
  closed: { code?: number; reason?: string } | null = null;

  send(message: ServerMessage): void {
    this.messages.push(message);
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }

  last<T extends ServerMessage['type']>(type: T): Msg<T> {
    const found = [...this.messages].reverse().find((m) => m.type === type) as Msg<T> | undefined;
    if (!found) {
      throw new Error(`No ${type} message; saw: ${this.messages.map((m) => m.type).join(', ') || '(none)'}`);
    }
    return found;
  }

  all<T extends ServerMessage['type']>(type: T): Msg<T>[] {
    return this.messages.filter((m) => m.type === type) as Msg<T>[];
  }

  has(type: ServerMessage['type']): boolean {
    return this.messages.some((m) => m.type === type);
  }

  clear(): void {
    this.messages = [];
  }
}

const LAN = 'http://192.168.1.50:3000';
const T0 = 1_000_000;

interface Seat {
  peer: FakePeer;
  id: string;
  token: string;
  name: string;
}

let managerRef: RoomManager | null = null;

function newManager(): RoomManager {
  managerRef = new RoomManager({ lanUrl: LAN });
  return managerRef;
}

function openRoom(manager: RoomManager): { host: FakePeer; code: string } {
  const host = new FakePeer();
  manager.handleMessage(host, { type: 'host:create' });
  return { host, code: host.last('room:created').code };
}

function addPlayer(
  manager: RoomManager,
  code: string,
  name: string,
  options: { wait?: boolean; locale?: string } = {},
): Seat {
  const peer = new FakePeer();
  const message: Record<string, unknown> = { type: 'player:join', code, name };
  if (options.wait !== undefined) message.wait = options.wait;
  if (options.locale !== undefined) message.locale = options.locale;
  manager.handleMessage(peer, message);
  const joined = peer.last('player:joined');
  const seated = joined.room.players.find((p) => p.id === joined.playerId);
  const waiting = joined.room.waiting.find((p) => p.id === joined.playerId);
  return {
    peer,
    id: joined.playerId,
    token: joined.token,
    name: (seated ?? waiting)?.name ?? name,
  };
}

function hostAction(manager: RoomManager, host: FakePeer, type: string, payload?: Record<string, unknown>): void {
  manager.handleMessage(host, { type: 'host:action', action: { type, payload } });
}

function startGame(manager: RoomManager, count: number, gameId: string) {
  const { host, code } = openRoom(manager);
  const seats: Seat[] = [];
  for (let i = 0; i < count; i++) seats.push(addPlayer(manager, code, `P${i + 1}`));
  manager.handleMessage(host, { type: 'host:selectGame', gameId });
  manager.handleMessage(host, { type: 'host:start' });
  const room = manager.rooms.get(code)!;
  return { host, code, seats, room };
}

function seatOf(seats: Seat[], id: string): Seat {
  const seat = seats.find((s) => s.id === id);
  if (!seat) throw new Error(`No seat ${id}`);
  return seat;
}

/** Quiet night -> host skips day -> everyone alive ejects the Compromised agent. */
function finishSignalCrewWin(
  manager: RoomManager,
  host: FakePeer,
  room: Room,
  seats: Seat[],
): void {
  const state = room.state as SignalLostState;
  const comp = state.players.find((p) => p.role === 'compromised')!;
  const alive = state.players.filter((p) => p.alive);

  vi.advanceTimersByTime(SIGNAL_NIGHT_MS + 25);
  expect((room.state as SignalLostState).phase).toBe('day');
  hostAction(manager, host, 'SKIP_DAY');
  expect((room.state as SignalLostState).phase).toBe('vote');

  const spare = alive.find((p) => p.id !== comp.id)!;
  for (const voter of alive) {
    const targetId = voter.id === comp.id ? spare.id : comp.id;
    manager.handleMessage(seatOf(seats, voter.id).peer, {
      type: 'player:action',
      action: { type: 'VOTE', payload: { targetId } },
    });
  }
  expect((room.state as SignalLostState).phase).toBe('over');
  expect((room.state as SignalLostState).winner).toBe('crew');
  expect(room.status).toBe('ended');
}

/** Rigs the reader close to the target score, then nobody finds the truth: reader wins. */
function finishBluffReaderWin(manager: RoomManager, room: Room, seats: Seat[]) {
  const state = room.state as BluffState;
  const readerId = state.readerId;
  state.players = state.players.map((p) => ({ ...p, score: p.id === readerId ? 4800 : 0 }));
  const answerers = seats.filter((s) => s.id !== readerId);
  answerers.forEach((s, index) => {
    manager.handleMessage(s.peer, {
      type: 'player:action',
      action: { type: 'SUBMIT_FAKE', payload: { text: `Fake answer ${index + 1}` } },
    });
  });
  expect((room.state as BluffState).phase).toBe('voting');
  const options = (room.state as BluffState).options!;
  answerers.forEach((s, index) => {
    const author = answerers[(index + 1) % answerers.length]!;
    const option = options.find((o) => o.authorId === author.id)!;
    manager.handleMessage(s.peer, {
      type: 'player:action',
      action: { type: 'VOTE', payload: { optionId: option.id } },
    });
  });
  expect((room.state as BluffState).phase).toBe('over');
  expect((room.state as BluffState).winnerId).toBe(readerId);
  expect(room.status).toBe('ended');
  return { readerId, room };
}

function roomOf(manager: RoomManager, code: string) {
  const room = manager.rooms.get(code);
  if (!room) throw new Error('Room missing');
  return room;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});

afterEach(() => {
  managerRef?.dispose();
  managerRef = null;
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('RoomManager — seat colours', () => {
  it('uses a fixed palette of at least 10 distinct readable hex colours', () => {
    expect(SEAT_COLORS.length).toBeGreaterThanOrEqual(10);
    expect(new Set(SEAT_COLORS).size).toBe(SEAT_COLORS.length);
    for (const color of SEAT_COLORS) expect(color).toMatch(/^#[0-9a-f]{6}$/);
  });

  it('assigns a distinct colour per seat at join and shares it with host and phones', () => {
    const manager = newManager();
    const { host, code } = openRoom(manager);
    expect(host.last('room:created').room.colors).toEqual({});
    const names = ['Ava', 'ليلى', 'Ben', 'يوسف', 'Mona'];
    const seats: Seat[] = [];
    for (const [index, name] of names.entries()) {
      const seat = addPlayer(manager, code, name);
      seats.push(seat);
      const joined = seat.peer.last('player:joined');
      expect(Object.keys(joined.room.colors)).toHaveLength(index + 1);
      for (const other of seats) {
        expect(Object.values(joined.room.colors)).toContain(joined.room.colors[other.id]);
      }
      // Host and existing players see the same map.
      expect(host.last('room:update').room.colors).toEqual(joined.room.colors);
    }
    const colors = host.last('room:update').room.colors;
    const assigned = seats.map((s) => colors[s.id]!);
    expect(new Set(assigned).size).toBe(5);
    for (const color of assigned) expect(SEAT_COLORS).toContain(color);
    // Snapshot maps are copies: mutating one cannot corrupt the others.
    const snapshot = seats[0]!.peer.last('room:update').room.colors;
    expect(snapshot).toEqual(colors);
    expect(snapshot).not.toBe(colors);
  });

  it('keeps 10 seats distinct, stable through selection/disconnects, and reuses a freed colour', () => {
    const manager = newManager();
    const { host, code } = openRoom(manager);
    const seats: Seat[] = [];
    for (let i = 0; i < 10; i++) seats.push(addPlayer(manager, code, `Seat${i + 1}`));
    const room = roomOf(manager, code);
    const before = { ...room.colors };
    expect(new Set(Object.values(before)).size).toBe(10);

    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'signal-lost' });
    expect(room.colors).toEqual(before);

    const removed = seats[2]!;
    manager.onDisconnect(removed.peer);
    expect(room.colors[removed.id]).toBe(before[removed.id]);
    manager.handleMessage(host, { type: 'host:removePlayer', playerId: removed.id });
    expect(room.colors[removed.id]).toBeUndefined();
    expect(host.last('room:update').room.colors[removed.id]).toBeUndefined();

    // The freed palette slot is reused by the next arrival.
    const replacement = addPlayer(manager, code, 'Newcomer');
    expect(room.colors[replacement.id]).toBe(before[removed.id]);
    expect(new Set(Object.values(room.colors)).size).toBe(10);
  });
});

describe('RoomManager — session scoreboard', () => {
  it('tracks games and wins across Signal Lost and Bluff in room state only', () => {
    const manager = newManager();
    const { host, seats, room } = startGame(manager, 5, 'signal-lost');
    const initial = room.state as SignalLostState;
    const signalWinners = new Set(
      initial.players.filter((p) => p.role !== 'compromised').map((p) => p.id),
    );
    const compromisedId = initial.players.find((p) => p.role === 'compromised')!.id;
    // Session bookkeeping never enters engine state.
    expect(JSON.stringify(initial)).not.toMatch(/session|gamesPlayed|wins|colors/i);

    finishSignalCrewWin(manager, host, room, seats);

    const ended = host.last('room:update').room;
    expect(ended.status).toBe('ended');
    expect(ended.session.gamesPlayed).toBe(1);
    expect(ended.session.players).toHaveLength(5);
    for (const entry of ended.session.players) {
      expect(entry.gamesPlayed).toBe(1);
      expect(entry.wins).toBe(signalWinners.has(entry.playerId) ? 1 : 0);
    }
    expect(ended.session.players.find((p) => p.playerId === compromisedId)!.wins).toBe(0);
    // Every phone receives the same session table when the game ends.
    for (const seat of seats) {
      const update = seat.peer.last('room:update').room;
      expect(update.status).toBe('ended');
      expect(update.session).toEqual(ended.session);
    }

    // Play again keeps the session, then switch to Bluff and finish a round.
    manager.handleMessage(host, { type: 'host:playAgain', gameId: 'bluff' });
    expect(host.last('room:update').room.session).toEqual(ended.session);
    manager.handleMessage(host, { type: 'host:start' });
    expect(room.status).toBe('playing');
    const { readerId } = finishBluffReaderWin(manager, room, seats);

    const afterTwo = host.last('room:update').room;
    expect(afterTwo.status).toBe('ended');
    expect(afterTwo.session.gamesPlayed).toBe(2);
    expect(afterTwo.session.players).toHaveLength(5);
    for (const entry of afterTwo.session.players) {
      expect(entry.gamesPlayed).toBe(2);
      const expected =
        (signalWinners.has(entry.playerId) ? 1 : 0) + (entry.playerId === readerId ? 1 : 0);
      expect(entry.wins, entry.name).toBe(expected);
    }
    expect(room.sessionGamesPlayed).toBe(2);
    // Session table keeps seat order and names.
    expect(afterTwo.session.players.map((p) => p.playerId)).toEqual(seats.map((s) => s.id));
    expect(afterTwo.session.players.map((p) => p.name)).toEqual(seats.map((s) => s.name));
    // Still nothing leaked into engine state.
    expect(JSON.stringify(room.state)).not.toMatch(/session|gamesPlayed/);
  });

  it('does not double count when the final view is broadcast again', () => {
    const manager = newManager();
    const { host, code, seats } = startGame(manager, 3, 'bluff');
    const room = roomOf(manager, code);
    const { readerId } = finishBluffReaderWin(manager, room, seats);
    expect(room.sessionGamesPlayed).toBe(1);
    // A late waiter joining during the ended state and the host toggling reveal
    // must not re-record the same finished game.
    const late = addPlayer(manager, code, 'Late', { wait: true });
    expect(late.id).toBeTruthy();
    manager.handleMessage(host, { type: 'host:setRevealEjected', enabled: true });
    expect(room.sessionGamesPlayed).toBe(1);
    expect(room.session.get(readerId)!.wins).toBe(1);
    expect(host.last('room:update').room.session.gamesPlayed).toBe(1);
  });
});

describe('RoomManager — play again and switching games', () => {
  it('validates playAgain: host only, only when over, valid optional gameId', () => {
    const manager = newManager();
    const { host, code, seats } = startGame(manager, 5, 'signal-lost');
    const room = roomOf(manager, code);

    manager.handleMessage(host, { type: 'host:playAgain' });
    expect(host.last('error').code).toBe('GAME_NOT_OVER');
    expect(host.last('error').message).toBe(t('en', 'error.gameNotOver'));

    seats[0]!.peer.clear();
    manager.handleMessage(seats[0]!.peer, { type: 'host:playAgain' });
    expect(seats[0]!.peer.last('error').code).toBe('NOT_IN_ROOM');

    finishSignalCrewWin(manager, host, room, seats);
    host.clear();
    manager.handleMessage(host, { type: 'host:playAgain', gameId: 'nope' });
    expect(host.last('error').code).toBe('UNKNOWN_GAME');
    expect(host.last('error').message).toBe(t('en', 'error.unknownGame'));
    host.clear();
    manager.handleMessage(host, { type: 'host:playAgain', gameId: 42 });
    expect(host.last('error').code).toBe('UNKNOWN_GAME');
    expect(host.last('error').message).toBe(t('en', 'error.pickGame'));
    expect(room.status).toBe('ended');
  });

  it('returns everyone to the lobby keeping seats, names, colours, locales, session and the reveal toggle', () => {
    const manager = newManager();
    const { host, code } = openRoom(manager);
    const seats: Seat[] = [
      addPlayer(manager, code, 'Ava', { locale: 'en' }),
      addPlayer(manager, code, 'ليلى', { locale: 'ar' }),
      addPlayer(manager, code, 'Ben'),
      addPlayer(manager, code, 'يوسف', { locale: 'ar' }),
      addPlayer(manager, code, 'Mona'),
    ];
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'signal-lost' });
    manager.handleMessage(host, { type: 'host:setRevealEjected', enabled: true });
    manager.handleMessage(host, { type: 'host:start' });
    const room = roomOf(manager, code);

    const before = {
      ids: seats.map((s) => s.id),
      names: room.players.map((p) => p.name),
      colors: { ...room.colors },
      revealEjected: room.revealEjected,
    };

    finishSignalCrewWin(manager, host, room, seats);
    const sessionAfterGame = host.last('room:update').room.session;
    expect(sessionAfterGame.gamesPlayed).toBe(1);
    for (const seat of seats) seat.peer.clear();
    host.clear();

    // Switch directly to the other game from the results screen.
    manager.handleMessage(host, { type: 'host:playAgain', gameId: 'bluff' });
    expect(room.status).toBe('lobby');
    expect(room.selectedGameId).toBe('bluff');
    expect(room.game).toBeNull();
    expect(room.state).toBeNull();
    expect(room.revealEjected).toBe(true);
    expect(room.players.map((p) => p.id)).toEqual(before.ids);
    expect(room.players.map((p) => p.name)).toEqual(before.names);
    expect(room.colors).toEqual(before.colors);
    expect(room.waiting).toEqual([]);

    const hostLobby = host.last('room:update').room;
    expect(hostLobby.status).toBe('lobby');
    expect(hostLobby.selectedGameId).toBe('bluff');
    expect(hostLobby.players.map((p) => ({ id: p.id, name: p.name, connected: p.connected }))).toEqual(
      before.ids.map((id, index) => ({ id, name: before.names[index], connected: true })),
    );
    expect(hostLobby.colors).toEqual(before.colors);
    expect(hostLobby.session).toEqual(sessionAfterGame);
    expect(hostLobby.session.gamesPlayed).toBe(1);
    expect(hostLobby.revealEjected).toBe(true);

    // Every phone is sent back to the lobby, in its own locale.
    for (const seat of seats) {
      const update = seat.peer.last('room:update').room;
      expect(update.status).toBe('lobby');
      expect(update.players.map((p) => p.id)).toEqual(before.ids);
      expect(update.colors).toEqual(before.colors);
      expect(update.session).toEqual(sessionAfterGame);
    }
    const arabicSeat = seats[1]!;
    const arabicGames = arabicSeat.peer.last('room:update').room.games;
    expect(arabicGames.find((g) => g.id === 'signal-lost')!.name).toBe(
      t('ar', 'game.signal-lost.name'),
    );
    expect(hostLobby.games.find((g) => g.id === 'signal-lost')!.name).toBe(
      t('en', 'game.signal-lost.name'),
    );

    // The same seats can immediately start the other game, no rejoin needed.
    manager.handleMessage(host, { type: 'host:start' });
    expect(room.status).toBe('playing');
    expect(room.selectedGameId).toBe('bluff');
    expect(room.players.map((p) => p.id)).toEqual(before.ids);
    expect((room.state as BluffState).players.map((p) => p.id)).toEqual(before.ids);

    // And playAgain is rejected while playing.
    host.clear();
    manager.handleMessage(host, { type: 'host:playAgain' });
    expect(host.last('error').code).toBe('GAME_NOT_OVER');
  });

  it('keeps the selected game when playAgain is sent without a gameId', () => {
    const manager = newManager();
    const { host, code, seats } = startGame(manager, 3, 'bluff');
    const room = roomOf(manager, code);
    finishBluffReaderWin(manager, room, seats);
    host.clear();
    manager.handleMessage(host, { type: 'host:playAgain' });
    expect(room.status).toBe('lobby');
    expect(room.selectedGameId).toBe('bluff');
    expect(host.last('room:update').room.status).toBe('lobby');
    expect(host.last('room:update').room.session.gamesPlayed).toBe(1);
  });
});

describe('RoomManager — removing disconnected players', () => {
  it('removes a disconnected seat only in the lobby and validates every rejection', () => {
    const manager = newManager();
    const { host, code } = openRoom(manager);
    const ava = addPlayer(manager, code, 'Ava');
    const ben = addPlayer(manager, code, 'Ben');
    const cleo = addPlayer(manager, code, 'Cleo');
    const room = roomOf(manager, code);

    manager.onDisconnect(ben.peer);
    expect(host.last('room:update').room.players.find((p) => p.id === ben.id)!.connected).toBe(false);
    expect(ava.peer.last('room:update').room.players.find((p) => p.id === ben.id)!.connected).toBe(false);

    manager.handleMessage(host, { type: 'host:removePlayer', playerId: ava.id });
    expect(host.last('error').code).toBe('PLAYER_CONNECTED');
    expect(host.last('error').message).toBe(t('en', 'error.cannotRemoveConnected'));
    expect(room.players).toHaveLength(3);

    host.clear();
    manager.handleMessage(host, { type: 'host:removePlayer', playerId: 'p_missing' });
    expect(host.last('error').code).toBe('PLAYER_NOT_FOUND');
    expect(host.last('error').message).toBe(t('en', 'error.playerNotFound'));

    host.clear();
    manager.handleMessage(host, { type: 'host:removePlayer', playerId: 42 });
    expect(host.last('error').code).toBe('BAD_MESSAGE');

    ava.peer.clear();
    cleo.peer.clear();
    host.clear();
    manager.handleMessage(host, { type: 'host:removePlayer', playerId: ben.id });
    expect(room.players.map((p) => p.name)).toEqual(['Ava', 'Cleo']);
    expect(room.colors[ben.id]).toBeUndefined();
    expect(room.session.has(ben.id)).toBe(false);
    expect(host.last('room:update').room.players.map((p) => p.name)).toEqual(['Ava', 'Cleo']);
    expect(ava.peer.last('room:update').room.players.map((p) => p.name)).toEqual(['Ava', 'Cleo']);
    expect(cleo.peer.last('room:update').room.players.map((p) => p.name)).toEqual(['Ava', 'Cleo']);

    // Removing the same id again is a not-found error.
    host.clear();
    manager.handleMessage(host, { type: 'host:removePlayer', playerId: ben.id });
    expect(host.last('error').code).toBe('PLAYER_NOT_FOUND');

    // A disconnected player can rejoin as a brand new seat while still in the lobby.
    const benAgain = addPlayer(manager, code, 'Ben');
    expect(benAgain.id).not.toBe(ben.id);
    expect(room.players).toHaveLength(3);
  });

  it('rejects removing a disconnected seat while a game is running', () => {
    const manager = newManager();
    const { host, code, seats } = startGame(manager, 5, 'signal-lost');
    const room = roomOf(manager, code);
    const victim = seats[1]!;
    manager.onDisconnect(victim.peer);
    expect(host.last('room:update').room.players.find((p) => p.id === victim.id)!.connected).toBe(false);

    host.clear();
    manager.handleMessage(host, { type: 'host:removePlayer', playerId: victim.id });
    expect(host.last('error').code).toBe('ALREADY_STARTED');
    expect(host.last('error').message).toBe(t('en', 'error.alreadyStarted'));
    expect(room.players).toHaveLength(5);
    expect(room.colors[victim.id]).toBeTruthy();

    // A phone cannot remove anyone.
    seats[0]!.peer.clear();
    manager.handleMessage(seats[0]!.peer, { type: 'host:removePlayer', playerId: victim.id });
    expect(seats[0]!.peer.last('error').code).toBe('NOT_IN_ROOM');
  });
});

describe('RoomManager — joining after the game started', () => {
  it('queues a wait-capable late arrival in the lobby without sending game views', () => {
    const manager = newManager();
    const { host, code, seats, room } = startGame(manager, 5, 'signal-lost');
    for (const seat of seats) seat.peer.clear();
    host.clear();

    const late = addPlayer(manager, code, 'Late', { wait: true, locale: 'ar' });
    const joined = late.peer.last('player:joined');
    expect(joined.room.status).toBe('playing');
    expect(joined.room.players).toHaveLength(5);
    expect(joined.room.waiting.map((p) => p.id)).toEqual([late.id]);
    expect(joined.room.waiting[0]).toMatchObject({ name: 'Late', connected: true });
    expect(late.peer.has('game:view')).toBe(false);
    expect(room.players).toHaveLength(5);
    expect(room.waiting.map((p) => p.name)).toEqual(['Late']);
    expect(room.colors[late.id]).toBeTruthy();
    expect(new Set(Object.values(room.colors)).size).toBe(6);

    const hostUpdate = host.last('room:update').room;
    expect(hostUpdate.players).toHaveLength(5);
    expect(hostUpdate.waiting).toEqual([{ id: late.id, name: 'Late', connected: true }]);
    expect(hostUpdate.colors[late.id]).toBe(room.colors[late.id]);
    expect(hostUpdate.session.players.some((p) => p.playerId === late.id)).toBe(false);
    // Seated phones are not spammed with lobby snapshots mid-game.
    for (const seat of seats) expect(seat.peer.has('room:update')).toBe(false);

    // A second late arrival updates the first waiter's lobby snapshot.
    late.peer.clear();
    const late2 = addPlayer(manager, code, 'LateToo', { wait: true });
    expect(room.waiting.map((p) => p.name)).toEqual(['Late', 'LateToo']);
    expect(room.colors[late.id]).not.toBe(room.colors[late2.id]);
    const waiterUpdate = late.peer.last('room:update').room;
    expect(waiterUpdate.waiting.map((p) => p.name)).toEqual(['Late', 'LateToo']);
    expect(late.peer.has('game:view')).toBe(false);
    expect(late2.peer.has('game:view')).toBe(false);
  });

  it('keeps the legacy JOIN_AFTER_START error for clients that do not send wait', () => {
    const manager = newManager();
    const { code, room } = startGame(manager, 5, 'signal-lost');
    const legacy = new FakePeer();
    manager.handleMessage(legacy, { type: 'player:join', code, name: 'Legacy' });
    expect(legacy.last('error').code).toBe('JOIN_AFTER_START');
    expect(legacy.has('player:joined')).toBe(false);
    expect(room.players).toHaveLength(5);
    expect(room.waiting).toHaveLength(0);

    const legacyFalse = new FakePeer();
    manager.handleMessage(legacyFalse, { type: 'player:join', code, name: 'Legacy2', wait: false });
    expect(legacyFalse.last('error').code).toBe('JOIN_AFTER_START');
  });

  it('reconnects a waiting player with its token, still without a game view', () => {
    const manager = newManager();
    const { host, code, room } = startGame(manager, 5, 'signal-lost');
    const late = addPlayer(manager, code, 'Late', { wait: true });
    const token = late.token;
    manager.onDisconnect(late.peer);
    expect(room.waiting[0]!.connected).toBe(false);
    expect(host.last('room:update').room.waiting[0]!.connected).toBe(false);

    host.clear();
    const fresh = new FakePeer();
    manager.handleMessage(fresh, { type: 'player:join', code, name: 'Late', token });
    const joined = fresh.last('player:joined');
    expect(joined.playerId).toBe(late.id);
    expect(joined.token).toBe(token);
    expect(fresh.has('game:view')).toBe(false);
    expect(room.waiting[0]!.connected).toBe(true);
    expect(room.players).toHaveLength(5);
    expect(host.last('room:update').room.waiting[0]).toMatchObject({ id: late.id, connected: true });
  });

  it('promotes waiting players into seats on playAgain, keeping colours and adding session entries', () => {
    const manager = newManager();
    const { host, code, seats, room } = startGame(manager, 5, 'signal-lost');
    const late1 = addPlayer(manager, code, 'Late One', { wait: true });
    const late2 = addPlayer(manager, code, 'Late Two', { wait: true, locale: 'ar' });
    const late1Color = room.colors[late1.id]!;
    const late2Color = room.colors[late2.id]!;
    late1.peer.clear();
    late2.peer.clear();
    host.clear();

    finishSignalCrewWin(manager, host, room, seats);
    // Still waiting while the results screen is up.
    expect(room.waiting.map((p) => p.id)).toEqual([late1.id, late2.id]);
    expect(host.last('room:update').room.session.players).toHaveLength(5);
    expect(late1.peer.has('game:view')).toBe(false);

    for (const s of [late1, late2]) s.peer.clear();
    host.clear();
    manager.handleMessage(host, { type: 'host:playAgain' });

    expect(room.status).toBe('lobby');
    expect(room.waiting).toEqual([]);
    expect(room.players.map((p) => p.id)).toEqual([...seats.map((s) => s.id), late1.id, late2.id]);
    expect(room.colors[late1.id]).toBe(late1Color);
    expect(room.colors[late2.id]).toBe(late2Color);

    const hostLobby = host.last('room:update').room;
    expect(hostLobby.players.map((p) => p.id)).toEqual([...seats.map((s) => s.id), late1.id, late2.id]);
    expect(hostLobby.waiting).toEqual([]);
    expect(hostLobby.session.gamesPlayed).toBe(1);
    expect(hostLobby.session.players).toHaveLength(7);
    expect(hostLobby.session.players.slice(5)).toEqual([
      { playerId: late1.id, name: 'Late One', wins: 0, gamesPlayed: 0 },
      { playerId: late2.id, name: 'Late Two', wins: 0, gamesPlayed: 0 },
    ]);
    expect(hostLobby.session.players.slice(0, 5).every((p) => p.gamesPlayed === 1)).toBe(true);

    // Both promoted players are sent the lobby with themselves seated.
    for (const waiter of [late1, late2]) {
      const update = waiter.peer.last('room:update').room;
      expect(update.status).toBe('lobby');
      expect(update.waiting).toEqual([]);
      expect(update.players.some((p) => p.id === waiter.id)).toBe(true);
      expect(update.session.players.some((p) => p.playerId === waiter.id)).toBe(true);
    }
    const arabicLobby = late2.peer.last('room:update').room;
    expect(arabicLobby.games.find((g) => g.id === 'signal-lost')!.name).toBe(
      t('ar', 'game.signal-lost.name'),
    );

    // The next game starts with all seven seats.
    manager.handleMessage(host, { type: 'host:start' });
    expect(room.status).toBe('playing');
    expect((room.state as SignalLostState).players.map((p) => p.id)).toEqual(room.players.map((p) => p.id));
    expect(late1.peer.last('game:view').view).toMatchObject({ game: 'signal-lost' });
  });

  it('counts seated plus waiting players against the capacity', () => {
    const manager = newManager();
    const { code, room } = startGame(manager, 5, 'signal-lost');
    for (let i = 0; i < 5; i++) addPlayer(manager, code, `Wait${i + 1}`, { wait: true });
    expect(room.players).toHaveLength(5);
    expect(room.waiting).toHaveLength(5);
    expect(new Set(Object.values(room.colors)).size).toBe(10);

    const extra = new FakePeer();
    manager.handleMessage(extra, { type: 'player:join', code, name: 'Eleventh', wait: true });
    expect(extra.last('error').code).toBe('ROOM_FULL');
    expect(extra.last('error').message).toContain('Signal Lost');
    expect(extra.last('error').message).toContain('10');
    expect(room.waiting).toHaveLength(5);
  });
});

describe('RoomManager — reveal roles to ejected players toggle', () => {
  it('defaults off and only the host can flip it with a boolean', () => {
    const manager = newManager();
    const { host, code } = openRoom(manager);
    const ava = addPlayer(manager, code, 'Ava');
    const room = roomOf(manager, code);
    expect(room.revealEjected).toBe(false);
    expect(host.last('room:created').room.revealEjected).toBe(false);
    expect(ava.peer.last('room:update').room.revealEjected).toBe(false);

    host.clear();
    manager.handleMessage(host, { type: 'host:setRevealEjected', enabled: 'yes' });
    expect(host.last('error').code).toBe('BAD_MESSAGE');
    expect(room.revealEjected).toBe(false);

    ava.peer.clear();
    manager.handleMessage(ava.peer, { type: 'host:setRevealEjected', enabled: true });
    expect(ava.peer.last('error').code).toBe('NOT_IN_ROOM');
    expect(room.revealEjected).toBe(false);

    host.clear();
    manager.handleMessage(host, { type: 'host:setRevealEjected', enabled: true });
    expect(room.revealEjected).toBe(true);
    expect(host.last('room:update').room.revealEjected).toBe(true);
    expect(ava.peer.last('room:update').room.revealEjected).toBe(true);
  });

  it('hides roles from ejected spectators by default and re-sends views live when toggled', () => {
    const manager = newManager();
    const { host, seats, room } = startGame(manager, 5, 'signal-lost');
    const state = room.state as SignalLostState;
    const ejectedPlayer = state.players.find((p) => p.role === 'crew')!;
    const target = seatOf(seats, ejectedPlayer.id);
    const otherSeat = seats.find((s) => s.id !== target.id)!;

    // Quiet night -> skip day -> eject the Crew member during the vote.
    vi.advanceTimersByTime(SIGNAL_NIGHT_MS + 25);
    hostAction(manager, host, 'SKIP_DAY');
    const alive = state.players.filter((p) => p.alive);
    for (const voter of alive) {
      const targetId = voter.id === ejectedPlayer.id ? otherSeat.id : ejectedPlayer.id;
      manager.handleMessage(seatOf(seats, voter.id).peer, {
        type: 'player:action',
        action: { type: 'VOTE', payload: { targetId } },
      });
    }
    expect((room.state as SignalLostState).phase).toBe('night');
    expect(room.status).toBe('playing');

    const hiddenSpectator = target.peer.last('game:view').view as SignalPlayerView;
    expect(hiddenSpectator.phase).toBe('night');
    expect(hiddenSpectator.spectator).toBe(true);
    expect(hiddenSpectator.rolesRevealed).toBe(false);
    expect(hiddenSpectator.players.every((p) => p.role === undefined)).toBe(true);
    const aliveView = otherSeat.peer.last('game:view').view as SignalPlayerView;
    expect(aliveView.rolesRevealed).toBe(false);
    expect(aliveView.players.every((p) => p.role === undefined)).toBe(true);

    // Host turns the toggle on mid-game: every view is re-sent.
    target.peer.clear();
    otherSeat.peer.clear();
    host.clear();
    manager.handleMessage(host, { type: 'host:setRevealEjected', enabled: true });
    expect(room.revealEjected).toBe(true);
    const shownSpectator = target.peer.last('game:view').view as SignalPlayerView;
    expect(shownSpectator.spectator).toBe(true);
    expect(shownSpectator.rolesRevealed).toBe(true);
    expect(shownSpectator.players.find((p) => p.id === otherSeat.id)!.role).toBeDefined();
    expect(shownSpectator.players.every((p) => typeof p.role === 'string')).toBe(true);
    // Living seats still only see their own private view, never others' roles.
    const stillHiddenAlive = otherSeat.peer.last('game:view').view as SignalPlayerView;
    expect(stillHiddenAlive.rolesRevealed).toBe(false);
    expect(stillHiddenAlive.players.every((p) => p.role === undefined)).toBe(true);
    expect(host.last('game:hostView').view).toMatchObject({ phase: 'night' });
    expect(target.peer.last('room:update').room.revealEjected).toBe(true);

    // Turning it back off hides the roles again.
    target.peer.clear();
    manager.handleMessage(host, { type: 'host:setRevealEjected', enabled: false });
    const hiddenAgain = target.peer.last('game:view').view as SignalPlayerView;
    expect(hiddenAgain.spectator).toBe(true);
    expect(hiddenAgain.rolesRevealed).toBe(false);
    expect(hiddenAgain.players.every((p) => p.role === undefined)).toBe(true);
  });
});
