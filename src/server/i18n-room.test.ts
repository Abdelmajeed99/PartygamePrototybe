import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type {
  BluffHostView,
  BluffPlayerView,
  BluffState,
} from '../games/bluff';
import { BLUFF_QUESTIONS } from '../games/bluff/questions';
import type {
  SignalHostView,
  SignalLostState,
  SignalPlayerView,
} from '../games/signal-lost';
import { t, type LocaleCode } from '../i18n';
import { ar } from '../locales/ar';
import { arBluffQuestions } from '../locales/ar-content';
import { en } from '../locales/en';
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
      throw new Error(
        `No ${type} message; saw: ${this.messages.map((m) => m.type).join(', ') || '(none)'}`,
      );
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
const ARABIC_SCRIPT = /[\u0600-\u06FF]/u;

interface Seat {
  peer: FakePeer;
  id: string;
  token: string;
  name: string;
  locale: LocaleCode;
}

let managerRef: RoomManager | null = null;

function newManager(): RoomManager {
  managerRef = new RoomManager({ lanUrl: LAN });
  return managerRef;
}

function createRoom(manager: RoomManager, locale?: string): { host: FakePeer; code: string } {
  const host = new FakePeer();
  manager.handleMessage(host, {
    type: 'host:create',
    ...(locale !== undefined ? { locale } : {}),
  });
  return { host, code: host.last('room:created').code };
}

function join(manager: RoomManager, code: string, name: string, locale?: string): Seat {
  const peer = new FakePeer();
  manager.handleMessage(peer, {
    type: 'player:join',
    code,
    name,
    ...(locale !== undefined ? { locale } : {}),
  });
  const joined = peer.last('player:joined');
  const normalized = locale?.toLowerCase().replace(/_/g, '-').split('-')[0];
  return {
    peer,
    id: joined.playerId,
    token: joined.token,
    name,
    locale: normalized === 'ar' ? 'ar' : 'en',
  };
}

function startGame(manager: RoomManager, host: FakePeer, gameId: string): void {
  manager.handleMessage(host, { type: 'host:selectGame', gameId });
  manager.handleMessage(host, { type: 'host:start' });
}

function playerAction(peer: FakePeer, type: string, payload?: Record<string, unknown>): void {
  managerRef!.handleMessage(peer, { type: 'player:action', action: { type, payload } });
}

function hostAction(peer: FakePeer, type: string, payload?: Record<string, unknown>): void {
  managerRef!.handleMessage(peer, { type: 'host:action', action: { type, payload } });
}

function bluffPlayer(seat: Seat): BluffPlayerView {
  return seat.peer.last('game:view').view as BluffPlayerView;
}

function bluffHost(host: FakePeer): BluffHostView {
  return host.last('game:hostView').view as BluffHostView;
}

function gameNames(locale: LocaleCode): string[] {
  return [t(locale, 'game.signal-lost.name'), t(locale, 'game.bluff.name')];
}

function gameDescriptions(locale: LocaleCode): string[] {
  return [
    t(locale, 'game.signal-lost.description'),
    t(locale, 'game.bluff.description'),
  ];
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

describe('RoomManager — per-peer locale in the lobby', () => {
  it('localizes room:created to the host locale and falls back to English', () => {
    const manager = newManager();

    const arabic = createRoom(manager, 'ar');
    const arGames = arabic.host.last('room:created').room.games;
    expect(arGames.map((g) => g.id)).toEqual(['signal-lost', 'bluff']);
    expect(arGames.map((g) => g.name)).toEqual([
      ar['game.signal-lost.name'],
      ar['game.bluff.name'],
    ]);
    expect(arGames.map((g) => g.description)).toEqual(gameDescriptions('ar'));
    for (const game of arGames) {
      expect(game.name).toMatch(ARABIC_SCRIPT);
      expect(game.description).toMatch(ARABIC_SCRIPT);
    }
    // Structural fields stay identical across locales.
    expect(arGames.map((g) => [g.minPlayers, g.maxPlayers])).toEqual([
      [5, 10],
      [3, 10],
    ]);

    // Default (no locale) and unknown locales use English.
    const english = createRoom(manager);
    expect(english.host.last('room:created').room.games.map((g) => g.name)).toEqual([
      'Signal Lost',
      'Bluff',
    ]);
    expect(english.host.last('room:created').room.games.map((g) => g.description)).toEqual(
      gameDescriptions('en'),
    );

    // Region/script/case variants normalize to the base language.
    for (const tag of ['ar-EG', 'AR_sa', 'ar']) {
      const room = createRoom(manager, tag);
      expect(room.host.last('room:created').room.games[0]!.name, tag).toBe(
        ar['game.signal-lost.name'],
      );
    }
    for (const tag of ['fr-FR', 'es', 'de-DE', 'xx']) {
      const room = createRoom(manager, tag);
      expect(room.host.last('room:created').room.games[0]!.name, tag).toBe('Signal Lost');
    }
  });

  it('gives each peer in one room lobby snapshots in its own language', () => {
    const manager = newManager();
    const { host, code } = createRoom(manager, 'ar');
    expect(host.last('room:created').room.games.map((g) => g.name)).toEqual(gameNames('ar'));

    // A peer can pick a language before joining; the stored choice applies to the join.
    const preset = new FakePeer();
    manager.handleMessage(preset, { type: 'client:setLocale', locale: 'ar' });
    expect(preset.messages).toEqual([]);

    const ava = join(manager, code, 'Ava'); // no locale -> English
    expect(ava.peer.last('player:joined').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    expect(ava.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    expect(host.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('ar'));

    manager.handleMessage(preset, { type: 'player:join', code, name: 'Nour' });
    expect(preset.last('player:joined').room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    expect(preset.last('player:joined').room.games.map((g) => g.description)).toEqual(
      gameDescriptions('ar'),
    );
    const nourId = preset.last('player:joined').playerId;

    const omar = join(manager, code, 'Omar', 'ar-EG'); // normalized to ar
    expect(omar.peer.last('player:joined').room.games.map((g) => g.name)).toEqual(gameNames('ar'));

    // The room now mixes English and Arabic clients; every lobby broadcast stays per-peer.
    expect(host.last('room:update').room.players.map((p) => p.name)).toEqual(['Ava', 'Nour', 'Omar']);
    expect(host.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    expect(ava.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    expect(ava.peer.last('room:update').room.players.map((p) => p.name)).toEqual([
      'Ava',
      'Nour',
      'Omar',
    ]);
    expect(preset.all('room:update').at(-1)!.room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    expect(omar.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('ar'));

    host.clear();
    ava.peer.clear();
    preset.clear();
    omar.peer.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'bluff' });

    for (const peer of [host, preset, omar.peer]) {
      const update = peer.last('room:update').room;
      expect(update.selectedGameId).toBe('bluff');
      expect(update.games.map((g) => g.name)).toEqual(gameNames('ar'));
    }
    const englishUpdate = ava.peer.last('room:update').room;
    expect(englishUpdate.selectedGameId).toBe('bluff');
    expect(englishUpdate.games.map((g) => g.name)).toEqual(gameNames('en'));

    // Client-sent locale switches take effect immediately and resync the lobby.
    ava.peer.clear();
    manager.handleMessage(ava.peer, { type: 'client:setLocale', locale: 'ar' });
    expect(ava.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    expect(ava.peer.has('game:hostView') || ava.peer.has('game:view')).toBe(false);

    // An unknown locale falls back to English for that peer only.
    host.clear();
    preset.clear();
    manager.handleMessage(omar.peer, { type: 'client:setLocale', locale: 'fr-CA' });
    expect(omar.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    expect(host.messages).toEqual([]);
    expect(preset.messages).toEqual([]);
    // Nour's id is still present and untouched by anyone's language choice.
    expect(manager.rooms.get(code)!.players.map((p) => p.id)).toContain(nourId);
  });
});

describe('RoomManager — per-peer locale while a game runs', () => {
  it('Bluff: localizes views per peer and resyncs on live locale switches', () => {
    const manager = newManager();
    const { host, code } = createRoom(manager, 'ar');
    const ava = join(manager, code, 'Ava'); // en
    const omar = join(manager, code, 'Omar', 'ar'); // ar
    const nour = join(manager, code, 'Nour'); // en
    startGame(manager, host, 'bluff');
    expect(manager.rooms.get(code)!.status).toBe('playing');

    const hostView = bluffHost(host);
    const index = arBluffQuestions.findIndex((q) => q.question === hostView.question!.question);
    expect(index).toBeGreaterThanOrEqual(0);
    const arQ = arBluffQuestions[index]!;
    const enQ = BLUFF_QUESTIONS[index]!;
    expect(arQ.question).not.toBe(enQ.question);
    expect(hostView.question!.question).toMatch(ARABIC_SCRIPT);
    expect(hostView.question).not.toHaveProperty('answer');
    expect(JSON.stringify(hostView)).not.toContain(enQ.question);
    expect(hostView.game).toBe('bluff');
    expect(hostView.phase).toBe('answering');

    for (const [seat, expected] of [
      [ava, enQ],
      [omar, arQ],
      [nour, enQ],
    ] as const) {
      const view = bluffPlayer(seat);
      expect(view.game).toBe('bluff');
      expect(view.question!.question, seat.name).toBe(expected.question);
      if (view.you!.isReader) {
        expect(view.question!.answer, seat.name).toBe(expected.answer);
      } else {
        expect(view.question).not.toHaveProperty('answer');
      }
    }
    // The English reader's answer is the English truth, the Arabic reader's the Arabic truth.
    if (bluffPlayer(ava).you!.isReader) {
      expect(bluffPlayer(ava).question!.answer).toBe(enQ.answer);
    }
    if (bluffPlayer(omar).you!.isReader) {
      expect(bluffPlayer(omar).question!.answer).toBe(arQ.answer);
    }

    // Live switch: a player moves to Arabic mid-round, without disturbing anyone else.
    const hostCount = host.messages.length;
    const omarCount = omar.peer.messages.length;
    const nourCount = nour.peer.messages.length;
    ava.peer.clear();
    manager.handleMessage(ava.peer, { type: 'client:setLocale', locale: 'ar' });
    expect(host.messages.length).toBe(hostCount);
    expect(omar.peer.messages.length).toBe(omarCount);
    expect(nour.peer.messages.length).toBe(nourCount);
    expect(ava.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    expect(ava.peer.last('room:update').room.status).toBe('playing');
    const avaAr = bluffPlayer(ava);
    expect(avaAr.question!.question).toBe(arQ.question);
    if (avaAr.you!.isReader) expect(avaAr.question!.answer).toBe(arQ.answer);

    // Live switch: the host moves to English mid-round and gets a fresh host view.
    host.clear();
    manager.handleMessage(host, { type: 'client:setLocale', locale: 'en' });
    expect(host.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    const hostEn = bluffHost(host);
    expect(hostEn.question!.question).toBe(enQ.question);

    // A player switching to an unsupported language falls back to English…
    omar.peer.clear();
    manager.handleMessage(omar.peer, { type: 'client:setLocale', locale: 'fr' });
    expect(omar.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    const omarEn = bluffPlayer(omar);
    expect(omarEn.question!.question).toBe(enQ.question);
    if (omarEn.you!.isReader) expect(omarEn.question!.answer).toBe(enQ.answer);

    // …and can switch back with a region tag (ar-EG -> ar).
    omar.peer.clear();
    manager.handleMessage(omar.peer, { type: 'client:setLocale', locale: 'ar-EG' });
    expect(omar.peer.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    const omarAr = bluffPlayer(omar);
    expect(omarAr.question!.question).toBe(arQ.question);
    if (omarAr.you!.isReader) expect(omarAr.question!.answer).toBe(arQ.answer);

    // English players keep English while the others switch: host en, Ava ar, Omar ar, Nour en.
    expect(host.has('error')).toBe(false);
    expect(bluffPlayer(ava).question!.question).toBe(arQ.question);
    expect(bluffPlayer(omar).question!.question).toBe(arQ.question);
    expect(bluffPlayer(nour).question!.question).toBe(enQ.question);
    expect(nour.peer.messages.length).toBe(nourCount);
  });

  it('Bluff: localizes the game-over outcome for every peer in its own language', () => {
    const manager = newManager();
    const { host, code } = createRoom(manager, 'ar');
    const seatLocales: LocaleCode[] = ['en', 'ar', 'en', 'ar', 'en', 'ar', 'en'];
    const seats = seatLocales.map((locale, i) => join(manager, code, `Seat${i + 1}`, locale));
    startGame(manager, host, 'bluff');

    const room = manager.rooms.get(code)!;
    const started = room.state as BluffState;
    const hostQuestion = bluffHost(host).question!.question;
    const index = arBluffQuestions.findIndex((q) => q.question === hostQuestion);
    expect(index).toBeGreaterThanOrEqual(0);
    const arQ = arBluffQuestions[index]!;
    const enQ = BLUFF_QUESTIONS[index]!;

    const answerers = seats.filter((s) => s.id !== started.readerId);
    expect(answerers).toHaveLength(6);
    const liar = answerers[0]!;
    const liarLoc = liar.locale;

    // Everyone else invents a unique lie; the Reader does not submit one.
    answerers.forEach((seat, i) => {
      playerAction(seat.peer, 'SUBMIT_FAKE', { text: `Made-up answer number ${i + 1}` });
    });
    expect((room.state as BluffState).phase).toBe('voting');
    const options = (room.state as BluffState).options!;
    const liarOption = options.find((o) => o.authorId === liar.id)!;
    const truthOption = options.find((o) => o.authorId === null)!;
    // The engine stores the canonical English truth; each locale renders its own.
    expect(truthOption.text).toBe(enQ.answer);

    // Five other answerers pick the liar's fake; the liar picks the truth.
    // The liar scores 5 * 1000 + 500 = 5500 and wins immediately.
    for (const seat of answerers) {
      const optionId = seat.id === liar.id ? truthOption.id : liarOption.id;
      playerAction(seat.peer, 'VOTE', { optionId });
    }

    expect((room.state as BluffState).phase).toBe('over');
    expect(room.status).toBe('ended');
    const expectedDetail = (locale: LocaleCode) =>
      t(locale, 'bluff.winDetail', { name: liar.name, score: 5500 });
    expect(expectedDetail(liarLoc)).not.toBe(expectedDetail(liarLoc === 'ar' ? 'en' : 'ar'));

    const hostOver = host.last('game:hostView');
    const hostView = hostOver.view as BluffHostView;
    expect(hostView.phase).toBe('over');
    expect(hostView.winnerId).toBe(liar.id);
    expect(hostView.winnerName).toBe(liar.name);
    expect(hostView.detail).toBe(t('ar', 'bluff.winDetail', { name: liar.name, score: 5500 }));
    expect(hostView.detail).toMatch(ARABIC_SCRIPT);
    expect(hostView.detail).toContain('5500');
    expect(hostOver.isOver).toEqual({ winner: liar.id, detail: hostView.detail });
    expect(hostView.reveal!.question).toBe(arQ.question);
    expect(hostView.reveal!.truth).toBe(arQ.answer);

    for (const seat of seats) {
      const msg = seat.peer.last('game:view');
      const view = msg.view as BluffPlayerView;
      const detail = expectedDetail(seat.locale);
      expect(view.phase, seat.name).toBe('over');
      expect(view.winnerId, seat.name).toBe(liar.id);
      expect(view.winnerName, seat.name).toBe(liar.name);
      expect(view.detail, seat.name).toBe(detail);
      expect(msg.isOver, seat.name).toEqual({ winner: liar.id, detail });
      expect(view.reveal!.question, seat.name).toBe(
        seat.locale === 'ar' ? arQ.question : enQ.question,
      );
      expect(view.reveal!.truth, seat.name).toBe(seat.locale === 'ar' ? arQ.answer : enQ.answer);
      if (seat.locale === 'ar') expect(view.detail).toMatch(ARABIC_SCRIPT);
    }
    // The reader of a lost round gets no points and no un-localized content.
    const readerSeat = seats.find((s) => s.id === started.readerId)!;
    expect(bluffPlayer(readerSeat).you!.score).toBe(0);

    // Any further move is refused in the host's language.
    host.clear();
    hostAction(host, 'NEXT_ROUND');
    expect(host.last('error').code).toBe('INVALID_ACTION');
    expect(host.last('error').message).toBe(ar['error.gameAlreadyOver']);
    expect(host.last('error').message).toMatch(ARABIC_SCRIPT);
  });

  it('Signal Lost: localizes the game-over outcome for every peer in its own language', () => {
    const manager = newManager();
    const { host, code } = createRoom(manager, 'ar');
    const seats: Seat[] = [
      join(manager, code, 'Ava', 'en'),
      join(manager, code, 'Omar', 'ar'),
      join(manager, code, 'Mia', 'en'),
      join(manager, code, 'Layla', 'ar'),
      join(manager, code, 'Ziad', 'en'),
    ];
    startGame(manager, host, 'signal-lost');
    const room = manager.rooms.get(code)!;
    const started = room.state as SignalLostState;
    expect(started.phase).toBe('night');
    expect(started.players.every((p) => p.alive)).toBe(true);
    expect((host.last('game:hostView').view as SignalHostView).phase).toBe('night');

    // Nobody acts at night: the 60s timer resolves it as a quiet, scattered night.
    vi.advanceTimersByTime(60_015);
    expect((host.last('game:hostView').view as SignalHostView).phase).toBe('day');
    for (const seat of seats) {
      expect((seat.peer.last('game:view').view as SignalPlayerView).phase, seat.name).toBe('day');
    }

    // Host skips the day -> vote.
    hostAction(host, 'SKIP_DAY');
    expect((host.last('game:hostView').view as SignalHostView).phase).toBe('vote');

    const compromised = (room.state as SignalLostState).players.find(
      (p) => p.role === 'compromised',
    )!;
    expect(compromised).toBeTruthy();
    const crewSeat = seats.find((s) => s.id !== compromised.id)!;

    for (const seat of seats) {
      const targetId = seat.id === compromised.id ? crewSeat.id : compromised.id;
      playerAction(seat.peer, 'VOTE', { targetId });
    }

    expect((room.state as SignalLostState).phase).toBe('over');
    expect(room.status).toBe('ended');

    const hostOver = host.last('game:hostView');
    const hostView = hostOver.view as SignalHostView;
    expect(hostView.phase).toBe('over');
    expect(hostView.winner).toBe('crew');
    expect(hostView.detail).toBe(ar['signal.detail.crewWins']);
    expect(hostView.detail).toMatch(ARABIC_SCRIPT);
    expect(hostOver.isOver).toEqual({ winner: 'crew', detail: ar['signal.detail.crewWins'] });
    expect(ar['signal.detail.crewWins']).not.toBe(en['signal.detail.crewWins']);

    for (const seat of seats) {
      const msg = seat.peer.last('game:view');
      const view = msg.view as SignalPlayerView;
      const detail = t(seat.locale, 'signal.detail.crewWins');
      expect(view.phase, seat.name).toBe('over');
      expect(view.winner, seat.name).toBe('crew');
      expect(view.detail, seat.name).toBe(detail);
      expect(msg.isOver, seat.name).toEqual({ winner: 'crew', detail });
      if (seat.locale === 'ar') expect(view.detail).toMatch(ARABIC_SCRIPT);
    }

    // An action after the game ends is refused in the sender's language.
    host.clear();
    hostAction(host, 'SKIP_DAY');
    expect(host.last('error').code).toBe('INVALID_ACTION');
    expect(host.last('error').message).toBe(ar['error.gameAlreadyOver']);
  });
});

describe('RoomManager — localized errors and malformed traffic', () => {
  it('sends lobby, action and malformed-message errors in the receiving peer’s language', () => {
    const manager = newManager();
    const { host, code } = createRoom(manager, 'ar');
    const ava = join(manager, code, 'Ava', 'en');

    // Host-only actions on a peer without a room.
    const strayHost = new FakePeer();
    manager.handleMessage(strayHost, { type: 'client:setLocale', locale: 'ar' });
    manager.handleMessage(strayHost, { type: 'host:selectGame', gameId: 'bluff' });
    expect(strayHost.last('error').code).toBe('NOT_IN_ROOM');
    expect(strayHost.last('error').message).toBe(ar['error.notInRoomHost']);
    expect(strayHost.last('error').message).toMatch(ARABIC_SCRIPT);

    const strayHostEn = new FakePeer();
    manager.handleMessage(strayHostEn, { type: 'host:selectGame', gameId: 'bluff' });
    expect(strayHostEn.last('error').message).toBe(en['error.notInRoomHost']);

    // Unknown game, localized for the Arabic host, then for the same host in English.
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'nope' });
    expect(host.last('error').code).toBe('UNKNOWN_GAME');
    expect(host.last('error').message).toBe(ar['error.unknownGame']);
    expect(host.last('error').message).toMatch(ARABIC_SCRIPT);

    manager.handleMessage(host, { type: 'client:setLocale', locale: 'en' });
    host.clear();
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'nope' });
    expect(host.last('error').message).toBe(en['error.unknownGame']);

    manager.handleMessage(host, { type: 'client:setLocale', locale: 'ar' });
    host.clear();

    // Malformed action shapes are rejected in the host's language.
    manager.handleMessage(host, { type: 'host:action', action: 'not-an-object' });
    expect(host.last('error').code).toBe('BAD_MESSAGE');
    expect(host.last('error').message).toBe(ar['error.malformedAction']);

    // Invalid player count interpolates localized game name + localized numerals.
    manager.handleMessage(host, { type: 'host:selectGame', gameId: 'bluff' });
    host.clear();
    manager.handleMessage(host, { type: 'host:start' });
    const countError = host.last('error');
    expect(countError.code).toBe('INVALID_PLAYER_COUNT');
    expect(countError.message).toBe(
      t('ar', 'error.invalidPlayerCount', {
        game: ar['game.bluff.name'],
        min: 3,
        max: 10,
        count: 1,
      }),
    );
    expect(countError.message).toContain('3–10');
    expect(countError.message).toContain('1');
    expect(countError.message).not.toMatch(/[٠-٩]/);
    expect(countError.message).toMatch(ARABIC_SCRIPT);

    // The English host gets the exact original English string.
    manager.handleMessage(host, { type: 'client:setLocale', locale: 'en' });
    host.clear();
    manager.handleMessage(host, { type: 'host:start' });
    expect(host.last('error').message).toBe('Bluff needs 3–10 players (you have 1).');
    expect(ava.peer.has('error')).toBe(false);

    // Join errors carry the incoming locale (or English when none is given).
    const badCode = new FakePeer();
    manager.handleMessage(badCode, { type: 'player:join', code: 'ZZZZ', name: 'Ava', locale: 'ar' });
    expect(badCode.last('error').code).toBe('ROOM_NOT_FOUND');
    expect(badCode.last('error').message).toBe(
      t('ar', 'error.roomNotFoundCode', { code: 'ZZZZ' }),
    );
    expect(badCode.last('error').message).toMatch(ARABIC_SCRIPT);

    const badCodeEn = new FakePeer();
    manager.handleMessage(badCodeEn, { type: 'player:join', code: 'ZZZZ', name: 'Ava' });
    expect(badCodeEn.last('error').message).toBe(
      'No room with code ZZZZ. Check the code on the host screen.',
    );

    const longName = new FakePeer();
    manager.handleMessage(longName, {
      type: 'player:join',
      code,
      name: 'x'.repeat(17),
      locale: 'ar',
    });
    expect(longName.last('error').code).toBe('INVALID_NAME');
    expect(longName.last('error').message).toBe(t('ar', 'error.nameTooLong', { max: 16 }));
    expect(longName.last('error').message).toContain('16');

    // A peer that never joined gets player-action errors in the language it picked.
    const strayPlayer = new FakePeer();
    manager.handleMessage(strayPlayer, { type: 'client:setLocale', locale: 'ar' });
    manager.handleMessage(strayPlayer, { type: 'player:action', action: { type: 'VOTE' } });
    expect(strayPlayer.last('error').code).toBe('NOT_IN_ROOM');
    expect(strayPlayer.last('error').message).toBe(ar['error.notInRoomPlayer']);
    expect(strayPlayer.last('error').message).toMatch(ARABIC_SCRIPT);

    // Malformed frames and unknown request types follow the same peer locale.
    strayPlayer.clear();
    manager.onMalformedMessage(strayPlayer);
    expect(strayPlayer.last('error').code).toBe('BAD_MESSAGE');
    expect(strayPlayer.last('error').message).toBe(ar['error.malformedMessage']);
    expect(strayPlayer.last('error').message).toMatch(ARABIC_SCRIPT);

    strayPlayer.clear();
    manager.handleMessage(strayPlayer, null);
    expect(strayPlayer.last('error').code).toBe('BAD_MESSAGE');
    expect(strayPlayer.last('error').message).toBe(ar['error.badRequest']);

    strayPlayer.clear();
    manager.handleMessage(strayPlayer, { type: 42 });
    expect(strayPlayer.last('error').message).toBe(ar['error.badRequest']);

    strayPlayer.clear();
    manager.handleMessage(strayPlayer, { type: 'does:not-exist' });
    expect(strayPlayer.last('error').message).toBe(ar['error.unknownRequest']);
    expect(strayPlayer.last('error').message).toMatch(ARABIC_SCRIPT);

    const defaultPeer = new FakePeer();
    manager.onMalformedMessage(defaultPeer);
    expect(defaultPeer.last('error').code).toBe('BAD_MESSAGE');
    expect(defaultPeer.last('error').message).toBe('Malformed message.');

    // A peer that joined in Arabic also gets malformed-frame errors in Arabic.
    const arabicPlayer = join(manager, code, 'Omar', 'ar');
    arabicPlayer.peer.clear();
    manager.onMalformedMessage(arabicPlayer.peer);
    expect(arabicPlayer.peer.last('error').message).toBe(ar['error.malformedMessage']);

    // Room full with a selected game: localized game name + capacity.
    const host2 = createRoom(manager, 'ar');
    manager.handleMessage(host2.host, { type: 'host:selectGame', gameId: 'signal-lost' });
    for (let i = 0; i < 10; i++) join(manager, host2.code, `Player${i + 1}`);
    const eleventh = new FakePeer();
    manager.handleMessage(eleventh, {
      type: 'player:join',
      code: host2.code,
      name: 'Eleventh',
      locale: 'ar',
    });
    expect(eleventh.last('error').code).toBe('ROOM_FULL');
    expect(eleventh.last('error').message).toBe(
      t('ar', 'error.roomFullGame', { game: ar['game.signal-lost.name'], capacity: 10 }),
    );
    expect(eleventh.last('error').message).toContain('10');
    expect(eleventh.last('error').message).not.toMatch(/[٠-٩]/);
    expect(eleventh.last('error').message).toMatch(ARABIC_SCRIPT);

    const eleventhEn = new FakePeer();
    manager.handleMessage(eleventhEn, {
      type: 'player:join',
      code: host2.code,
      name: 'Eleventh',
    });
    expect(eleventhEn.last('error').message).toContain('Signal Lost');
    expect(eleventhEn.last('error').message).toContain('10');
  });
});

describe('RoomManager — reconnect, replacement and room closure in each locale', () => {
  it('localizes reconnection views and tells a replaced tab in that tab’s language', () => {
    const manager = newManager();
    const { host, code } = createRoom(manager, 'ar');
    const ava = join(manager, code, 'Ava', 'ar');
    const ben = join(manager, code, 'Ben', 'en');
    const cleo = join(manager, code, 'Cleo', 'ar');
    join(manager, code, 'Dina', 'en'); // fourth seat so Bluff has enough answerers
    startGame(manager, host, 'bluff');
    const room = manager.rooms.get(code)!;

    const index = arBluffQuestions.findIndex((q) => q.question === bluffHost(host).question!.question);
    expect(index).toBeGreaterThanOrEqual(0);
    const arQ = arBluffQuestions[index]!;
    const enQ = BLUFF_QUESTIONS[index]!;

    // A new tab with the same seat token takes over while the old tab is still connected.
    const tabEn = new FakePeer();
    manager.handleMessage(tabEn, {
      type: 'player:join',
      code,
      token: ava.token,
      locale: 'en',
    });
    const rejoinedEn = tabEn.last('player:joined');
    expect(rejoinedEn.playerId).toBe(ava.id);
    expect(rejoinedEn.token).toBe(ava.token);
    expect(rejoinedEn.room.games.map((g) => g.name)).toEqual(gameNames('en'));
    const viewEn = tabEn.last('game:view');
    const viewEnBluff = viewEn.view as BluffPlayerView;
    expect(viewEnBluff.you!.id).toBe(ava.id);
    expect(viewEnBluff.question!.question).toBe(enQ.question);
    if (viewEnBluff.you!.isReader) expect(viewEnBluff.question!.answer).toBe(enQ.answer);
    // The old tab was told, in Arabic (the language it had been using), why it lost the seat.
    expect(ava.peer.last('error').code).toBe('SESSION_REPLACED');
    expect(ava.peer.last('error').message).toBe(ar['error.sessionReplaced']);
    expect(ava.peer.last('error').message).toMatch(ARABIC_SCRIPT);
    expect(ava.peer.closed).toEqual({ code: 4001, reason: 'session_replaced' });
    // The host sees the seat still online, with Arabic lobby content.
    expect(room.players.find((p) => p.id === ava.id)!.connected).toBe(true);
    expect(host.last('room:update').room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    expect(host.last('room:update').room.players.find((p) => p.id === ava.id)!.connected).toBe(true);

    // Another tab steals the seat, this time from an English tab and asking for Arabic.
    const tabAr = new FakePeer();
    manager.handleMessage(tabAr, {
      type: 'player:join',
      code,
      token: ava.token,
      locale: 'ar',
    });
    expect(tabEn.last('error').code).toBe('SESSION_REPLACED');
    expect(tabEn.last('error').message).toBe(en['error.sessionReplaced']);
    expect(tabEn.closed).toEqual({ code: 4001, reason: 'session_replaced' });
    const rejoinedAr = tabAr.last('player:joined');
    expect(rejoinedAr.room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    const viewAr = tabAr.last('game:view').view as BluffPlayerView;
    expect(viewAr.question!.question).toBe(arQ.question);
    if (viewAr.you!.isReader) expect(viewAr.question!.answer).toBe(arQ.answer);

    // Ben drops; his seat keeps the game alive.
    manager.onDisconnect(ben.peer);
    expect(room.players.find((p) => p.id === ben.id)!.connected).toBe(false);
    expect(host.last('room:update').room.players.find((p) => p.id === ben.id)!.connected).toBe(false);

    // Ben reconnects with his token but no locale: a brand-new connection defaults to English.
    const benAgain = new FakePeer();
    manager.handleMessage(benAgain, { type: 'player:join', code, token: ben.token });
    expect(benAgain.last('player:joined').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    expect((benAgain.last('game:view').view as BluffPlayerView).question!.question).toBe(enQ.question);
    expect(host.last('room:update').room.players.find((p) => p.id === ben.id)!.connected).toBe(true);

    // Cleo drops and reconnects asking for Arabic: her mid-game view is localized.
    manager.onDisconnect(cleo.peer);
    const cleoAgain = new FakePeer();
    manager.handleMessage(cleoAgain, {
      type: 'player:join',
      code,
      token: cleo.token,
      locale: 'ar',
    });
    expect(cleoAgain.last('player:joined').room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    const cleoView = cleoAgain.last('game:view').view as BluffPlayerView;
    expect(cleoView.question!.question).toBe(arQ.question);
    // Ben's new connection has only ever seen English content.
    expect(benAgain.messages.filter((m) => m.type === 'game:view')).toHaveLength(1);
    expect(benAgain.has('error')).toBe(false);
  });

  it('explains room closure to each player in that player’s language and clears stale locales', () => {
    const manager = newManager();
    const { host, code } = createRoom(manager, 'ar');
    const ava = join(manager, code, 'Ava', 'en');
    const omar = join(manager, code, 'Omar', 'ar');

    manager.onDisconnect(host);
    expect(manager.rooms.has(code)).toBe(false);
    expect(host.has('room:closed')).toBe(false);

    const avaClosed = ava.peer.last('room:closed');
    expect(avaClosed.reason).toBe('host_disconnected');
    expect(avaClosed.message).toBe(en['closed.hostDisconnected']);
    expect(ava.peer.closed).toEqual({ code: 4000, reason: 'host_disconnected' });

    const omarClosed = omar.peer.last('room:closed');
    expect(omarClosed.reason).toBe('host_disconnected');
    expect(omarClosed.message).toBe(ar['closed.hostDisconnected']);
    expect(omarClosed.message).toMatch(ARABIC_SCRIPT);
    expect(omar.peer.closed).toEqual({ code: 4000, reason: 'host_disconnected' });

    // The host's Arabic choice was cleared with the connection: a new room defaults to English.
    manager.handleMessage(host, { type: 'host:create' });
    expect(host.last('room:created').room.games.map((g) => g.name)).toEqual(gameNames('en'));
    const newCode = host.last('room:created').code;
    expect(newCode).not.toBe(code);

    // A host who opens a new room while players are waiting closes the old room per player locale.
    const host2 = createRoom(manager, 'ar');
    const mia = join(manager, host2.code, 'Mia', 'en');
    const layla = join(manager, host2.code, 'Layla', 'ar');
    host2.host.clear();
    manager.handleMessage(host2.host, { type: 'host:create' });
    const rebuilt = host2.host.last('room:created');
    expect(rebuilt.code).not.toBe(host2.code);
    expect(rebuilt.room.games.map((g) => g.name)).toEqual(gameNames('ar'));
    expect(manager.rooms.has(host2.code)).toBe(false);
    expect(manager.rooms.has(rebuilt.code)).toBe(true);
    expect(host2.host.has('room:closed')).toBe(false);

    expect(mia.peer.last('room:closed').reason).toBe('host_started_new_room');
    expect(mia.peer.last('room:closed').message).toBe(en['closed.hostStartedNewRoom']);
    expect(mia.peer.closed).toEqual({ code: 4000, reason: 'host_started_new_room' });
    expect(layla.peer.last('room:closed').reason).toBe('host_started_new_room');
    expect(layla.peer.last('room:closed').message).toBe(ar['closed.hostStartedNewRoom']);
    expect(layla.peer.last('room:closed').message).toMatch(ARABIC_SCRIPT);
    expect(layla.peer.closed).toEqual({ code: 4000, reason: 'host_started_new_room' });

    // Closed players lost their stored locale and rejoin the new room in the default language.
    manager.handleMessage(mia.peer, { type: 'player:join', code: rebuilt.code, name: 'Mia' });
    expect(mia.peer.last('player:joined').room.games.map((g) => g.name)).toEqual(gameNames('en'));
  });
});
