import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BluffPlayerView, BluffState } from '../games/bluff';
import type { SignalLostState, SignalPlayerView } from '../games/signal-lost';
import type { ServerMessage } from '../shared/protocol';
import { RoomManager, type Peer } from './room';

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

function openRoom(manager: RoomManager): { host: FakePeer; code: string } {
  const host = new FakePeer();
  manager.handleMessage(host, { type: 'host:create' });
  return { host, code: host.last('room:created').code };
}

function addPlayer(manager: RoomManager, code: string, name: string): Seat {
  const peer = new FakePeer();
  manager.handleMessage(peer, { type: 'player:join', code, name });
  const joined = peer.last('player:joined');
  const nameInRoom = joined.room.players.find((p) => p.id === joined.playerId)?.name ?? name;
  return { peer, id: joined.playerId, token: joined.token, name: nameInRoom };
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

function playerAction(peer: FakePeer, type: string, payload?: Record<string, unknown>): void {
  managerRef!.handleMessage(peer, { type: 'player:action', action: { type, payload } });
}
function hostAction(peer: FakePeer, type: string, payload?: Record<string, unknown>): void {
  managerRef!.handleMessage(peer, { type: 'host:action', action: { type, payload } });
}
let managerRef: RoomManager | null = null;

function newManager(): RoomManager {
  managerRef = new RoomManager({ lanUrl: LAN });
  return managerRef;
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

describe('RoomManager — lobby', () => {
  it('creates a room with code, LAN URLs and the game registry; joins update everyone', () => {
    const manager = newManager();
    const host = new FakePeer();
    manager.handleMessage(host, { type: 'host:create' });
    const created = host.last('room:created');
    expect(created.code).toMatch(/^[A-Z2-9]{4}$/);
    expect(created.lanUrl).toBe(LAN);
    expect(created.joinUrl).toBe(`${LAN}/play?code=${created.code}`);
    expect(created.room.games.map((g) => g.id)).toEqual(['signal-lost', 'bluff']);
    expect(created.room.status).toBe('lobby');
    expect(created.room.selectedGameId).toBeNull();
    expect(created.room.players).toEqual([]);

    const ava = addPlayer(manager, created.code.toLowerCase(), '  Ava  ');
    expect(ava.name).toBe('Ava');
    expect(ava.token.length).toBeGreaterThan(20);
    expect(ava.peer.last('player:joined').room.players).toEqual([
      { id: ava.id, name: 'Ava', connected: true },
    ]);
    expect(host.last('room:update').room.players).toEqual([{ id: ava.id, name: 'Ava', connected: true }]);

    addPlayer(manager, created.code, 'Ben');
    expect(ava.peer.all('room:update').at(-1)!.room.players.map((p) => p.name)).toEqual(['Ava', 'Ben']);
    expect(host.last('room:update').room.players).toHaveLength(2);

    host.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'bluff' });
    expect(host.last('room:update').room.selectedGameId).toBe('bluff');
    expect(ava.peer.last('room:update').room.selectedGameId).toBe('bluff');
  });

  it('rejects bad room codes, blank/oversized names and players past capacity', () => {
    const manager = newManager();
    const { host, code } = openRoom(manager);

    const stray = new FakePeer();
    manager.handleMessage(stray, { type: 'player:join', code: 'ZZZZ', name: 'Ava' });
    expect(stray.last('error').code).toBe('ROOM_NOT_FOUND');
    stray.clear();
    manager.handleMessage(stray, { type: 'player:join', code: '', name: 'Ava' });
    expect(stray.last('error').message).toMatch(/code/i);
    stray.clear();
    manager.handleMessage(stray, { type: 'player:join', code, name: '   ' });
    expect(stray.last('error').code).toBe('INVALID_NAME');
    stray.clear();
    manager.handleMessage(stray, { type: 'player:join', code, name: 'x'.repeat(17) });
    expect(stray.last('error').code).toBe('INVALID_NAME');
    stray.clear();
    manager.handleMessage(stray, { type: 'player:join', code, name: '\u0007\u0000' });
    expect(stray.last('error').code).toBe('INVALID_NAME');
    expect(manager.rooms.get(code)!.players).toHaveLength(0);

    for (let i = 0; i < 10; i++) addPlayer(manager, code, `P${i + 1}`);
    stray.clear();
    manager.handleMessage(stray, { type: 'player:join', code, name: 'Eleventh' });
    expect(stray.last('error').code).toBe('ROOM_FULL');

    host.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'signal-lost' });
    stray.clear();
    manager.handleMessage(stray, { type: 'player:join', code, name: 'Eleventh' });
    expect(stray.last('error').code).toBe('ROOM_FULL');
    expect(stray.last('error').message).toMatch(/Signal Lost/);
    expect(manager.rooms.get(code)!.players).toHaveLength(10);

    const second = new FakePeer();
    manager.handleMessage(second, { type: 'host:create' });
    expect(second.last('room:created').code).not.toBe(code);
    expect(manager.rooms.size).toBe(2);
  });

  it('selectGame validates the registry and Start is blocked outside min/max players', () => {
    const manager = newManager();
    const { host, code } = openRoom(manager);
    addPlayer(manager, code, 'Ava');
    addPlayer(manager, code, 'Ben');

    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'nope' });
    expect(host.last('error').code).toBe('UNKNOWN_GAME');
    host.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 42 });
    expect(host.last('error').code).toBe('UNKNOWN_GAME');

    host.clear();
    manager.handleMessage(host, { type: 'host:start' });
    expect(host.last('error').code).toBe('NO_GAME_SELECTED');

    host.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'bluff' });
    host.clear();
    manager.handleMessage(host, { type: 'host:start' });
    expect(host.last('error').code).toBe('INVALID_PLAYER_COUNT');
    expect(host.last('error').message).toContain('3\u201310');
    expect(host.last('error').message).toContain('2');

    host.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'signal-lost' });
    host.clear();
    manager.handleMessage(host, { type: 'host:start' });
    expect(host.last('error').code).toBe('INVALID_PLAYER_COUNT');
    expect(host.last('error').message).toContain('5\u201310');
    expect(manager.rooms.get(code)!.status).toBe('lobby');

    // A third player makes Bluff legal, but the actual game hasn't started yet.
    addPlayer(manager, code, 'Cleo');
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'bluff' });
    host.clear();
    manager.handleMessage(host, { type: 'host:start' });
    expect(host.last('game:hostView')).toBeTruthy();
    expect(manager.rooms.get(code)!.status).toBe('playing');

    host.clear();
    manager.handleMessage(host, { type: 'host:start' });
    expect(host.last('error').code).toBe('ALREADY_STARTED');
    host.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'signal-lost' });
    expect(host.last('error').code).toBe('ALREADY_STARTED');
  });
});

describe('RoomManager — running games', () => {
  it('starts Signal Lost with a 60s deadline and sends each seat only its own filtered view', () => {
    const manager = newManager();
    const { host, seats, room } = startGame(manager, 7, 'signal-lost');
    const state = room.state as SignalLostState;
    expect(room.status).toBe('playing');

    const hostMessage = host.last('game:hostView');
    expect(hostMessage.deadline).toBe(T0 + 60_000);
    expect(hostMessage.serverNow).toBe(T0);
    expect(hostMessage.isOver).toBeNull();
    expect(hostMessage.view).toMatchObject({ game: 'signal-lost', phase: 'night', round: 1 });
    expect(JSON.stringify(hostMessage.view)).not.toContain('"role"');

    for (const seat of seats) {
      const views = seat.peer.all('game:view');
      expect(views).toHaveLength(1);
      const view = views[0]!.view as SignalPlayerView;
      expect(view.you.id).toBe(seat.id);
      expect(view.you.name).toBe(seat.name);
      expect(view.you.role).toBe(state.players.find((p) => p.id === seat.id)!.role);
      expect(views[0]!.deadline).toBe(T0 + 60_000);
    }

    const crewSeat = seats.find((s) => state.players.find((p) => p.id === s.id)!.role === 'crew')!;
    expect(JSON.stringify(crewSeat.peer.last('game:view').view)).not.toContain('"compromised"');
    expect(JSON.stringify(crewSeat.peer.last('game:view').view)).not.toContain('"medic"');

    // An invalid move from a Crew player is rejected and nothing is broadcast.
    host.clear();
    seats.forEach((s) => s.peer.clear());
    const before = JSON.stringify(room.state);
    const someone = state.players.find((p) => p.role !== 'compromised')!;
    playerAction(seats.find((s) => s.id === someone.id)!.peer, 'PICK_TARGET', { targetId: seats[0]!.id });
    expect(seats.find((s) => s.id === someone.id)!.peer.last('error').code).toBe('INVALID_ACTION');
    expect(host.has('game:hostView')).toBe(false);
    expect(seats.every((s) => !s.peer.has('game:view'))).toBe(true);
    expect(JSON.stringify(room.state)).toBe(before);

    // Spoofing host/system actions from a player socket fails.
    const compSeat = seats.find((s) => state.players.find((p) => p.id === s.id)!.role === 'compromised')!;
    compSeat.peer.clear();
    playerAction(compSeat.peer, 'BEGIN');
    expect(compSeat.peer.last('error').code).toBe('INVALID_ACTION');
    compSeat.peer.clear();
    playerAction(compSeat.peer, 'TIMEOUT');
    expect(compSeat.peer.last('error').code).toBe('INVALID_ACTION');
    compSeat.peer.clear();
    playerAction(compSeat.peer, 'SKIP_DAY');
    expect(compSeat.peer.last('error').code).toBe('INVALID_ACTION');
  });

  it('drives Signal Lost timers: night → day → vote → next night, and lets the host skip the day', () => {
    const manager = newManager();
    const { host, seats, room } = startGame(manager, 5, 'signal-lost');
    host.clear();
    seats.forEach((s) => s.peer.clear());

    // Night 60s: nothing at exactly 60_000 (15ms cushion), resolves just after.
    vi.advanceTimersByTime(60_000);
    expect(host.has('game:hostView')).toBe(false);
    vi.advanceTimersByTime(20);
    const dayMessage = host.last('game:hostView');
    expect(dayMessage.view).toMatchObject({ phase: 'day', round: 1 });
    expect(dayMessage.serverNow).toBe(T0 + 60_015);
    expect(dayMessage.deadline).toBe(dayMessage.serverNow + 180_000);
    for (const seat of seats) {
      expect((seat.peer.last('game:view').view as SignalPlayerView).phase).toBe('day');
    }

    // Players cannot skip; the host can.
    const before = JSON.stringify(room.state);
    const seat0 = seats[0]!;
    seat0.peer.clear();
    playerAction(seat0.peer, 'SKIP_DAY');
    expect(seat0.peer.last('error').code).toBe('INVALID_ACTION');
    hostAction(host, 'PLAYER_ACTION_SHOULD_FAIL');
    expect(host.last('error').code).toBe('INVALID_ACTION');
    expect(JSON.stringify(room.state)).toBe(before);

    hostAction(host, 'SKIP_DAY');
    const voteMessage = host.last('game:hostView');
    expect(voteMessage.view).toMatchObject({ phase: 'vote', round: 1 });
    expect(voteMessage.serverNow).toBe(T0 + 60_020);
    expect(voteMessage.deadline).toBe(voteMessage.serverNow + 30_000);

    // Vote times out with no ballots → nobody ejected → night of round 2.
    host.clear();
    vi.advanceTimersByTime(30_015);
    const night2 = host.last('game:hostView');
    expect(night2.view).toMatchObject({ phase: 'night', round: 2 });
    expect(night2.view).toMatchObject({ lastVote: { ejectedId: null, tie: false } });
    expect(night2.serverNow).toBe(voteMessage.deadline! + 15);
    expect(night2.deadline).toBe(night2.serverNow + 60_000);
    expect(manager.rooms.get(room.code)!.status).toBe('playing');
  });

  it('runs a Bluff round through player intents and lets only the host advance', () => {
    const manager = newManager();
    const { host, seats, room } = startGame(manager, 3, 'bluff');
    const state = room.state as BluffState;
    const readerSeat = seats.find((s) => s.id === state.readerId)!;
    const answerers = seats.filter((s) => s.id !== state.readerId);
    expect(host.last('game:hostView').deadline).toBeNull();

    // The Reader cannot submit a fake.
    readerSeat.peer.clear();
    playerAction(readerSeat.peer, 'SUBMIT_FAKE', { text: 'Reader lies' });
    expect(readerSeat.peer.last('error').code).toBe('INVALID_ACTION');

    playerAction(answerers[0]!.peer, 'SUBMIT_FAKE', { text: 'A fake answer' });
    expect((room.state as BluffState).phase).toBe('answering');
    playerAction(answerers[1]!.peer, 'SUBMIT_FAKE', { text: 'Another fake' });
    const voting = room.state as BluffState;
    expect(voting.phase).toBe('voting');
    const truthOption = voting.options!.find((o) => o.authorId === null)!;
    const fake0 = voting.options!.find((o) => o.authorId === answerers[0]!.id)!;

    // Answerer 0 finds the truth; answerer 1 votes answerer 0's fake.
    playerAction(answerers[0]!.peer, 'VOTE', { optionId: truthOption.id });
    playerAction(answerers[1]!.peer, 'VOTE', { optionId: fake0.id });
    const revealed = room.state as BluffState;
    expect(revealed.phase).toBe('reveal');
    const view = answerers[0]!.peer.last('game:view').view as BluffPlayerView;
    expect(view.reveal).not.toBeNull();
    expect(view.reveal!.truth).toBe(revealed.lastRound!.truth);
    expect(view.winnerId).toBeNull();
    const hostReveal = host.last('game:hostView');
    expect(hostReveal.view).toMatchObject({ phase: 'reveal', canAdvance: true });
    expect(hostReveal.deadline).toBeNull();

    // A player cannot advance; the host can.
    answerers[0]!.peer.clear();
    playerAction(answerers[0]!.peer, 'NEXT_ROUND');
    expect(answerers[0]!.peer.last('error').code).toBe('INVALID_ACTION');
    hostAction(host, 'NEXT_ROUND');
    const next = room.state as BluffState;
    expect(next.round).toBe(2);
    expect(next.phase).toBe('answering');
    expect(next.readerId).toBe(seats[(seats.findIndex((s) => s.id === state.readerId) + 1) % seats.length]!.id);
  });

  it('lets a refreshed player rejoin their seat by token mid-game without losing anyone', () => {
    const manager = newManager();
    const { host, code, seats, room } = startGame(manager, 7, 'signal-lost');
    const state = room.state as SignalLostState;
    const comp = state.players.find((p) => p.role === 'compromised')!;
    const seat = seats.find((s) => s.id === comp.id)!;

    host.clear();
    manager.onDisconnect(seat.peer);
    expect(host.last('room:update').room.players.find((p) => p.id === comp.id)!.connected).toBe(false);
    expect(host.last('room:update').room.players).toHaveLength(7);
    expect(room.players).toHaveLength(7);
    expect((room.state as SignalLostState).players).toHaveLength(7);

    // Newcomers and stale tokens are turned away once the game is running.
    const late = new FakePeer();
    manager.handleMessage(late, { type: 'player:join', code, name: 'Late' });
    expect(late.last('error').code).toBe('JOIN_AFTER_START');
    const stale = new FakePeer();
    manager.handleMessage(stale, { type: 'player:join', code, name: 'Late', token: 'not-a-real-token' });
    expect(stale.last('error').code).toBe('JOIN_AFTER_START');
    expect(manager.rooms.get(code)!.players).toHaveLength(7);

    // A refresh with the saved token (no name) restores the exact seat.
    const again = new FakePeer();
    host.clear();
    manager.handleMessage(again, { type: 'player:join', code, name: 'Changed Name', token: seat.token });
    const joined = again.last('player:joined');
    expect(joined.playerId).toBe(comp.id);
    expect(joined.token).toBe(seat.token);
    expect(joined.room.players.find((p) => p.id === comp.id)!.name).toBe(seat.name);
    const view = again.last('game:view').view as SignalPlayerView;
    expect(view.you.id).toBe(comp.id);
    expect(view.you.role).toBe('compromised');
    expect(host.last('room:update').room.players.find((p) => p.id === comp.id)!.connected).toBe(true);
    expect(room.players).toHaveLength(7);

    // The reconnected seat can keep acting: pick a Crew-side target.
    const target = state.players.find((p) => p.alive && p.role !== 'compromised')!;
    again.clear();
    playerAction(again, 'PICK_TARGET', { targetId: target.id });
    const latest = again.all('game:view').at(-1)!.view as SignalPlayerView;
    expect(latest.night?.yourPick).toBe(target.id);

    // A second tab reconnecting the same seat replaces the first connection.
    const third = new FakePeer();
    manager.handleMessage(third, { type: 'player:join', code, token: seat.token });
    expect(third.last('player:joined').playerId).toBe(comp.id);
    expect(again.closed?.reason).toBe('session_replaced');
    expect(room.players).toHaveLength(7);
  });

  it('lets a lobby player reconnect with a token too, and treats an unknown lobby token as a fresh join', () => {
    const manager = newManager();
    const { code } = openRoom(manager);
    const ava = addPlayer(manager, code, 'Ava');
    manager.onDisconnect(ava.peer);
    expect(manager.rooms.get(code)!.players[0]!.connected).toBe(false);

    const again = new FakePeer();
    manager.handleMessage(again, { type: 'player:join', code, token: ava.token });
    expect(again.last('player:joined').playerId).toBe(ava.id);
    expect(again.last('player:joined').room.players).toHaveLength(1);

    // In the lobby a stale token simply joins as a new player.
    const fresh = new FakePeer();
    manager.handleMessage(fresh, { type: 'player:join', code, name: 'Ben', token: 'stale-token' });
    expect(fresh.last('player:joined').playerId).not.toBe(ava.id);
    expect(manager.rooms.get(code)!.players).toHaveLength(2);
  });
});

describe('RoomManager — teardown and graceful errors', () => {
  it('destroys the room when the host disconnects, tells every player and cancels timers', () => {
    const manager = newManager();
    const { host, seats, code } = startGame(manager, 5, 'signal-lost');
    seats.forEach((s) => s.peer.clear());

    manager.onDisconnect(host);
    expect(manager.rooms.size).toBe(0);
    for (const seat of seats) {
      const closed = seat.peer.last('room:closed');
      expect(closed.reason).toBe('host_disconnected');
      expect(closed.message.length).toBeGreaterThan(5);
      expect(seat.peer.closed).toEqual({ code: 4000, reason: 'host_disconnected' });
    }

    // Player sockets closing after the room is gone is harmless, and pending timers are dead.
    const counts = seats.map((s) => s.peer.messages.length);
    seats.forEach((s) => manager.onDisconnect(s.peer));
    vi.advanceTimersByTime(10 * 60_000);
    expect(seats.map((s) => s.peer.messages.length)).toEqual(counts);
    expect(manager.rooms.has(code)).toBe(false);

    // A late move from a player is answered politely.
    const stray = new FakePeer();
    manager.handleMessage(stray, { type: 'player:action', action: { type: 'PICK_TARGET', payload: {} } });
    expect(stray.last('error').code).toBe('NOT_IN_ROOM');
  });

  it('closes the old room for its players when the host creates a new room after a game', () => {
    const manager = newManager();
    const { host, seats } = startGame(manager, 5, 'signal-lost');
    seats.forEach((s) => s.peer.clear());
    host.clear();

    manager.handleMessage(host, { type: 'host:create' });
    const created = host.last('room:created');
    expect(created.room.players).toEqual([]);
    expect(manager.rooms.size).toBe(1);
    expect(manager.rooms.has(created.code)).toBe(true);
    for (const seat of seats) {
      const closed = seat.peer.last('room:closed');
      expect(closed.reason).toBe('host_started_new_room');
      expect(seat.peer.closed?.code).toBe(4000);
    }
  });

  it('answers malformed messages and out-of-turn commands with errors instead of crashing', () => {
    const manager = newManager();
    const stray = new FakePeer();
    for (const raw of [null, 42, 'hello', [], {}, { type: 42 }, { type: 'nope' }]) {
      stray.clear();
      manager.handleMessage(stray, raw);
      expect(stray.last('error').code).toBe('BAD_MESSAGE');
    }
    stray.clear();
    manager.handleMessage(stray, { type: 'host:start' });
    expect(stray.last('error').code).toBe('NOT_IN_ROOM');
    stray.clear();
    manager.handleMessage(stray, { type: 'host:create' });
    const code = stray.last('room:created').code;

    stray.clear();
    manager.handleMessage(stray, { type: 'host:selectGame', gameId: 123 });
    expect(stray.last('error').code).toBe('UNKNOWN_GAME');
    stray.clear();
    manager.handleMessage(stray, { type: 'host:selectGame', gameId: 'bluff' });
    stray.clear();
    manager.handleMessage(stray, { type: 'host:action', action: { type: 'NEXT_ROUND' } });
    expect(stray.last('error').code).toBe('INVALID_ACTION');
    stray.clear();
    manager.handleMessage(stray, { type: 'host:action', action: { type: 99 } });
    expect(stray.last('error').code).toBe('BAD_MESSAGE');
    stray.clear();
    manager.handleMessage(stray, { type: 'player:join', code, name: 'Sneaky host' });
    expect(stray.last('error').code).toBe('BAD_MESSAGE');
    stray.clear();
    manager.handleMessage(stray, { type: 'host:action', action: 'not-an-object' });
    expect(stray.last('error').code).toBe('BAD_MESSAGE');

    // A joined player sending garbage gets an error and stays seated.
    const ava = addPlayer(manager, code, 'Ava');
    ava.peer.clear();
    manager.handleMessage(ava.peer, { type: 'player:action', action: { type: '' } });
    expect(ava.peer.last('error').code).toBe('BAD_MESSAGE');
    ava.peer.clear();
    playerAction(ava.peer, 'SUBMIT_FAKE', { text: 'hello' });
    expect(ava.peer.last('error').code).toBe('INVALID_ACTION');
    expect(manager.rooms.get(code)!.players).toHaveLength(1);
  });

  it('ignores a player seat trying to act for someone else (identity comes from the socket)', () => {
    const manager = newManager();
    const { room, seats } = startGame(manager, 5, 'signal-lost');
    const state = room.state as SignalLostState;
    const comp = state.players.find((p) => p.role === 'compromised')!;
    const compSeat = seats.find((s) => s.id === comp.id)!;
    const crewSeat = seats.find((s) => state.players.find((p) => p.id === s.id)!.role === 'crew')!;
    const target = state.players.find((p) => p.alive && p.role !== 'compromised' && p.id !== crewSeat.id)!;

    crewSeat.peer.clear();
    // The attacker injects a foreign playerId both in the action and the payload.
    manager.handleMessage(crewSeat.peer, {
      type: 'player:action',
      playerId: comp.id,
      action: { type: 'PICK_TARGET', playerId: comp.id, payload: { targetId: target.id, playerId: comp.id } },
    });
    expect(crewSeat.peer.last('error').code).toBe('INVALID_ACTION');
    expect((room.state as SignalLostState).night.picks).toEqual({});
    expect((room.state as SignalLostState).phase).toBe('night');

    // The real Compromised seat can make the same pick.
    compSeat.peer.clear();
    playerAction(compSeat.peer, 'PICK_TARGET', { targetId: target.id });
    expect((room.state as SignalLostState).night.picks[comp.id]).toBe(target.id);
  });
});
