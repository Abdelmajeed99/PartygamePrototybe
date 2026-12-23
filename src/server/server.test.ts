import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ClientMessage, ServerMessage } from '../shared/protocol';
import { startServer, type StartedServer } from './index';

type Msg<T extends ServerMessage['type']> = Extract<ServerMessage, { type: T }>;

class TestClient {
  readonly ws: WebSocket;
  readonly messages: ServerMessage[] = [];
  closed = false;
  private readonly claimed = new Set<ServerMessage>();
  private readonly waiters: {
    match: (m: ServerMessage) => boolean;
    resolve: (m: ServerMessage) => void;
    reject: (error: Error) => void;
    timer: NodeJS.Timeout;
  }[] = [];

  private constructor(url: string) {
    this.ws = new WebSocket(url);
    this.ws.on('message', (data) => {
      const message = JSON.parse(data.toString()) as ServerMessage;
      this.messages.push(message);
      this.pump();
    });
    this.ws.on('close', () => {
      this.closed = true;
      for (const waiter of this.waiters.splice(0)) {
        clearTimeout(waiter.timer);
        waiter.reject(new Error('socket closed while waiting for a message'));
      }
    });
    this.ws.on('error', () => {
      // close follows
    });
  }

  static connect(url: string): Promise<TestClient> {
    const client = new TestClient(url);
    return new Promise((resolve, reject) => {
      client.ws.once('open', () => resolve(client));
      client.ws.once('error', (error) => reject(error));
    });
  }

  private pump(): void {
    for (let i = 0; i < this.waiters.length; i++) {
      const waiter = this.waiters[i]!;
      const found = this.messages.find((m) => !this.claimed.has(m) && waiter.match(m));
      if (!found) continue;
      this.claimed.add(found);
      this.waiters.splice(i, 1);
      clearTimeout(waiter.timer);
      waiter.resolve(found);
      i--;
    }
  }

  send(message: ClientMessage): void {
    this.ws.send(JSON.stringify(message));
  }

  sendRaw(text: string): void {
    this.ws.send(text);
  }

  waitFor<T extends ServerMessage['type']>(
    type: T,
    predicate?: (message: Msg<T>) => boolean,
    timeoutMs = 4000,
  ): Promise<Msg<T>> {
    const match = (m: ServerMessage): boolean =>
      m.type === type && (predicate ? predicate(m as Msg<T>) : true);
    const existing = this.messages.find((m) => !this.claimed.has(m) && match(m));
    if (existing) {
      this.claimed.add(existing);
      return Promise.resolve(existing as Msg<T>);
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const index = this.waiters.findIndex((w) => w.timer === timer);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`timed out waiting for ${type}; saw: ${this.messages.map((m) => m.type).join(', ')}`));
      }, timeoutMs);
      this.waiters.push({
        match,
        resolve: (m) => resolve(m as Msg<T>),
        reject,
        timer,
      });
    });
  }

  close(): void {
    this.ws.close();
  }
}

let tmpDir: string;
let server: StartedServer;
let wsUrl: string;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'party-platform-'));
  fs.writeFileSync(
    path.join(tmpDir, 'index.html'),
    '<!doctype html><html><body><div id="root">Party Platform test shell</div></body></html>',
  );
  fs.mkdirSync(path.join(tmpDir, 'assets'));
  fs.writeFileSync(path.join(tmpDir, 'assets', 'app.js'), 'console.log("test asset");');
  server = await startServer({ port: 0, lanIp: '192.168.1.99', clientDir: tmpDir, quiet: true });
  wsUrl = `ws://127.0.0.1:${server.port}/ws`;
});

afterAll(async () => {
  await server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('HTTP server', () => {
  it('binds an ephemeral port, serves the built client shell on / and /play, and serves assets', async () => {
    const base = `http://127.0.0.1:${server.port}`;
    const health = await fetch(`${base}/healthz`);
    expect(health.status).toBe(200);

    for (const route of ['/', '/play', `/play?code=ABCD`, '/host']) {
      const res = await fetch(`${base}${route}`);
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('text/html');
      expect(await res.text()).toContain('Party Platform test shell');
    }

    const asset = await fetch(`${base}/assets/app.js`);
    expect(asset.status).toBe(200);
    expect(asset.headers.get('content-type')).toContain('javascript');
    expect(await asset.text()).toContain('test asset');

    const missing = await fetch(`${base}/assets/missing.js`);
    expect(missing.status).toBe(404);

    const post = await fetch(`${base}/`, { method: 'POST' });
    expect(post.status).toBe(405);
  });
});

describe('WebSocket flow (/ws)', () => {
  it('hosts, joins, starts Signal Lost, survives a reconnect, and closes the room on host disconnect', async () => {
    const host = await TestClient.connect(wsUrl);
    host.send({ type: 'host:create' });
    const created = await host.waitFor('room:created');
    expect(created.code).toMatch(/^[A-Z2-9]{4}$/);
    expect(created.lanUrl).toBe(`http://192.168.1.99:${server.port}`);
    expect(created.joinUrl).toBe(`http://192.168.1.99:${server.port}/play?code=${created.code}`);
    expect(created.room.games.map((g) => g.id)).toEqual(['signal-lost', 'bluff']);

    const seats: { client: TestClient; id: string; token: string; name: string }[] = [];
    const names = ['Ava', 'Ben', 'Cleo', 'Dara', 'Eli', 'Fay'];
    for (let i = 0; i < 6; i++) {
      const client = await TestClient.connect(wsUrl);
      client.send({ type: 'player:join', code: created.code, name: names[i]! });
      const joined = await client.waitFor('player:joined');
      seats.push({ client, id: joined.playerId, token: joined.token, name: names[i]! });
    }
    await host.waitFor('room:update', (m) => m.room.players.length === 6);

    // Too many players for nothing: Bluff / Signal Lost accept 6. Check a 3-player game blocking via host UX is unit-tested.
    host.send({ type: 'host:selectGame', gameId: 'signal-lost' });
    await host.waitFor('room:update', (m) => m.room.selectedGameId === 'signal-lost');
    await seats[0]!.client.waitFor('room:update', (m) => m.room.selectedGameId === 'signal-lost');

    host.send({ type: 'host:start' });
    const hostView = await host.waitFor('game:hostView');
    expect(hostView.view).toMatchObject({ game: 'signal-lost', phase: 'night', round: 1 });
    expect(hostView.isOver).toBeNull();
    expect(hostView.deadline).toBeGreaterThan(hostView.serverNow);
    expect(JSON.stringify(hostView.view)).not.toContain('"role"');

    for (const seat of seats) {
      const view = await seat.client.waitFor('game:view');
      expect((view.view as { you: { id: string; name: string } }).you).toMatchObject({
        id: seat.id,
        name: seat.name,
      });
      expect(view.deadline).toBe(hostView.deadline);
    }

    // A newcomer without a seat token is refused once the game has started.
    const late = await TestClient.connect(wsUrl);
    late.send({ type: 'player:join', code: created.code, name: 'Late' });
    expect((await late.waitFor('error')).code).toBe('JOIN_AFTER_START');
    late.close();

    // Seat 0 drops off the network: seat remains, host sees them offline.
    const dropping = seats[0]!;
    dropping.client.close();
    await host.waitFor('room:update', (m) => m.room.players.find((p) => p.id === dropping.id)?.connected === false);
    expect(server.manager.rooms.get(created.code)!.players).toHaveLength(6);

    // Seat 0 refreshes and rejoins with the saved token: same seat, private view restored.
    const revived = await TestClient.connect(wsUrl);
    revived.send({ type: 'player:join', code: created.code, token: dropping.token });
    const rejoined = await revived.waitFor('player:joined');
    expect(rejoined.playerId).toBe(dropping.id);
    expect(rejoined.room.players).toHaveLength(6);
    const rejoinedView = await revived.waitFor('game:view');
    expect((rejoinedView.view as { you: { id: string } }).you.id).toBe(dropping.id);
    await host.waitFor('room:update', (m) => m.room.players.find((p) => p.id === dropping.id)?.connected === true);

    // Invalid moves get a graceful error; malformed frames get a graceful error too.
    revived.send({ type: 'player:action', action: { type: 'NOT_A_REAL_ACTION' } });
    expect((await revived.waitFor('error')).code).toBe('INVALID_ACTION');
    revived.sendRaw('{not json');
    expect((await revived.waitFor('error')).code).toBe('BAD_MESSAGE');

    // Host disconnects: room dies and every remaining phone is told.
    host.close();
    for (const seat of seats.slice(1)) {
      const closed = await seat.client.waitFor('room:closed');
      expect(closed.reason).toBe('host_disconnected');
    }
    const closedForRevived = await revived.waitFor('room:closed');
    expect(closedForRevived.reason).toBe('host_disconnected');
    expect(server.manager.rooms.has(created.code)).toBe(false);

    // Give sockets a beat to finish closing, then make sure the clients are truly disconnected.
    await new Promise((resolve) => setTimeout(resolve, 100));
    for (const seat of seats.slice(1)) expect(seat.client.closed).toBe(true);
    expect(revived.closed).toBe(true);
  });

  it('hosts a complete Bluff round over the wire and rotates the Reader', async () => {
    const host = await TestClient.connect(wsUrl);
    host.send({ type: 'host:create' });
    const created = await host.waitFor('room:created');

    const seats: { client: TestClient; id: string; name: string }[] = [];
    for (const name of ['Ava', 'Ben', 'Cleo']) {
      const client = await TestClient.connect(wsUrl);
      client.send({ type: 'player:join', code: created.code, name });
      const joined = await client.waitFor('player:joined');
      seats.push({ client, id: joined.playerId, name });
    }
    await host.waitFor('room:update', (m) => m.room.players.length === 3);
    host.send({ type: 'host:selectGame', gameId: 'bluff' });
    await host.waitFor('room:update', (m) => m.room.selectedGameId === 'bluff');
    host.send({ type: 'host:start' });

    const firstViews = await Promise.all(seats.map((s) => s.client.waitFor('game:view')));
    const readerId = (firstViews[0]!.view as { readerId: string }).readerId;
    for (const view of firstViews) {
      const typed = view.view as {
        you: { id: string; isReader: boolean };
        question: { question: string; answer?: string };
      };
      expect(typed.you.isReader).toBe(typed.you.id === readerId);
      if (typed.you.isReader) expect(typeof typed.question.answer).toBe('string');
      else expect(typed.question).not.toHaveProperty('answer');
    }

    const readers = seats.filter((s) => s.id === readerId);
    const answerers = seats.filter((s) => s.id !== readerId);
    expect(readers).toHaveLength(1);
    expect(answerers).toHaveLength(2);

    answerers[0]!.client.send({ type: 'player:action', action: { type: 'SUBMIT_FAKE', payload: { text: 'Fake one' } } });
    answerers[1]!.client.send({ type: 'player:action', action: { type: 'SUBMIT_FAKE', payload: { text: 'Fake two' } } });
    const votingView = await answerers[0]!.client.waitFor('game:view', (m) => (m.view as { phase: string }).phase === 'voting');
    const options = (votingView.view as { options: { id: string; text: string; isOwnFake: boolean }[] }).options;
    expect(options).toHaveLength(3);
    expect(options.some((o) => o.isOwnFake)).toBe(true);
    const hostVoting = await host.waitFor('game:hostView', (m) => (m.view as { phase: string }).phase === 'voting');
    expect((hostVoting.view as { options: { text: string }[] }).options).toHaveLength(3);
    expect(JSON.stringify(hostVoting.view)).not.toContain('authorId');
    expect(JSON.stringify(hostVoting.view)).not.toContain('"truth"');

    // Both answerers vote: answerer[0] votes for answerer[1]'s fake, answerer[1] votes for answerer[0]'s fake.
    const own0 = options.find((o) => o.isOwnFake)!.id;
    const otherView = await answerers[1]!.client.waitFor('game:view', (m) => (m.view as { phase: string }).phase === 'voting');
    const own1 = (otherView.view as { options: { id: string; isOwnFake: boolean }[] }).options.find((o) => o.isOwnFake)!.id;
    answerers[0]!.client.send({ type: 'player:action', action: { type: 'VOTE', payload: { optionId: own1 } } });
    answerers[1]!.client.send({ type: 'player:action', action: { type: 'VOTE', payload: { optionId: own0 } } });

    const reveal = await host.waitFor('game:hostView', (m) => (m.view as { phase: string }).phase === 'reveal');
    expect((reveal.view as { reveal: unknown }).reveal).not.toBeNull();
    const readerReveal = await readers[0]!.client.waitFor('game:view', (m) => (m.view as { phase: string }).phase === 'reveal');
    expect((readerReveal.view as { reveal: { readerBonus: boolean } }).reveal.readerBonus).toBe(true); // nobody found the truth

    host.send({ type: 'host:action', action: { type: 'NEXT_ROUND' } });
    const round2 = await host.waitFor('game:hostView', (m) => (m.view as { round: number }).round === 2);
    expect((round2.view as { phase: string }).phase).toBe('answering');
    const nextReaderId = (round2.view as { readerId: string }).readerId;
    expect(nextReaderId).not.toBe(readerId);
    expect(nextReaderId).toBe(seats[(seats.findIndex((s) => s.id === readerId) + 1) % seats.length]!.id);

    // Player cannot advance the round; host leaving closes this room.
    answerers[1]!.client.send({ type: 'player:action', action: { type: 'NEXT_ROUND' } });
    expect((await answerers[1]!.client.waitFor('error')).code).toBe('INVALID_ACTION');
    host.close();
    for (const seat of seats) {
      expect((await seat.client.waitFor('room:closed')).reason).toBe('host_disconnected');
      seat.client.close();
    }
  });

  it('rejects non-upgrade HTTP requests on /ws', async () => {
    const res = await fetch(`http://127.0.0.1:${server.port}/ws`);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});
