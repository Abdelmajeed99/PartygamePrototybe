import { describe, expect, it } from 'vitest';
import { GameSession } from '../harness';
import { HOST_ID } from '../types';
import {
  SIGNAL_DAY_MS,
  SIGNAL_NIGHT_MS,
  SIGNAL_VOTE_MS,
  signalLost,
  type SignalLostState,
  type SignalPlayer,
  type SignalRole,
} from './index';

type S = GameSession<SignalLostState>;

function started(n: number, seed = 101, now = 1_000_000): S {
  const s = new GameSession(signalLost, n, seed);
  s.begin(now);
  return s;
}

function byRole(s: S, role: SignalRole, aliveOnly = true): SignalPlayer[] {
  return s.state.players.filter((p) => p.role === role && (!aliveOnly || p.alive));
}

function aliveCrewSide(s: S): SignalPlayer[] {
  return s.state.players.filter((p) => p.alive && p.role !== 'compromised');
}

function eligibleVoters(s: S): SignalPlayer[] {
  return s.state.players.filter((p) => p.alive && p.id !== s.state.day?.cutOffId);
}

/** Everyone who is allowed to vote votes for `targetId` (the target votes for `spareId`). */
function passVote(s: S, targetId: string): void {
  const voters = eligibleVoters(s).filter((p) => p.id !== targetId);
  const spare = s.state.players.find((p) => p.alive && p.id !== targetId)!;
  for (const voter of voters) {
    s.expectAccepted({ playerId: voter.id, type: 'VOTE', payload: { targetId } }, `${voter.name} votes ${targetId}`);
  }
  if (eligibleVoters(s).some((p) => p.id === targetId)) {
    s.expectAccepted({ playerId: targetId, type: 'VOTE', payload: { targetId: spare.id } }, 'target votes spare');
  }
}

/** Night with no Compromised action at all: times out into a day with nobody cut off. */
function quietNightToVote(s: S): void {
  const nightDeadline = s.deadline()!;
  s.expectAccepted({ type: 'TIMEOUT', now: nightDeadline }, 'night timeout');
  expect(s.state.phase).toBe('day');
  s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY' }, 'host skips day');
  expect(s.state.phase).toBe('vote');
}

describe('Signal Lost — setup', () => {
  it('assigns roles: 1 Compromised for 5-6 players, 2 for 7-10, always exactly one Medic', () => {
    for (const n of [5, 6, 7, 8, 9, 10]) {
      const s = new GameSession(signalLost, n, 42);
      const roles = s.state.players.map((p) => p.role);
      const compromised = n >= 7 ? 2 : 1;
      expect(roles.filter((r) => r === 'compromised')).toHaveLength(compromised);
      expect(roles.filter((r) => r === 'medic')).toHaveLength(1);
      expect(roles.filter((r) => r === 'crew')).toHaveLength(n - compromised - 1);
      expect(s.state.players.every((p) => p.alive)).toBe(true);
      expect(s.state.started).toBe(false);
      expect(s.over()).toBeNull();
    }
  });

  it('BEGIN starts round 1 night with a 60 second deadline, and nothing works before BEGIN', () => {
    const s = new GameSession(signalLost, 5, 7);
    const comp = byRole(s, 'compromised', false)[0]!;
    const crew = byRole(s, 'crew', false)[0]!;
    s.expectRejected({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: crew.id } });
    s.expectRejected({ playerId: HOST_ID, type: 'SKIP_DAY' });
    s.expectRejected({ type: 'TIMEOUT', now: 9_999_999 });
    expect(s.deadline()).toBeNull();

    s.begin(100_000);
    expect(s.state.started).toBe(true);
    expect(s.state.phase).toBe('night');
    expect(s.state.round).toBe(1);
    expect(s.deadline()).toBe(100_000 + SIGNAL_NIGHT_MS);

    s.expectRejected({ playerId: crew.id, type: 'BEGIN' });
    s.expectRejected({ type: 'BEGIN', now: 100_100 });
    expect(s.deadline()).toBe(100_000 + SIGNAL_NIGHT_MS);
  });
});

describe('Signal Lost — night', () => {
  it('validates night actions: only Compromised pick Crew-side targets, only the Medic protects', () => {
    const s = started(5);
    const comp = byRole(s, 'compromised')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    const crew = byRole(s, 'crew');

    s.expectRejected({ playerId: crew[0]!.id, type: 'PICK_TARGET', payload: { targetId: crew[1]!.id } }, 'crew picks');
    s.expectRejected({ playerId: medic.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id } }, 'medic picks');
    s.expectRejected({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: comp.id } }, 'comp picks self');
    s.expectRejected({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: 'ghost' } }, 'unknown target');
    s.expectRejected({ playerId: comp.id, type: 'PICK_TARGET', payload: {} }, 'missing target');
    s.expectRejected({ playerId: comp.id, type: 'PROTECT', payload: { targetId: crew[0]!.id } }, 'comp protects');
    s.expectRejected({ playerId: crew[0]!.id, type: 'PROTECT', payload: { targetId: crew[0]!.id } }, 'crew protects');
    s.expectRejected({ playerId: medic.id, type: 'PROTECT', payload: { targetId: 'ghost' } }, 'medic protects ghost');
    s.expectRejected({ playerId: comp.id, type: 'VOTE', payload: { targetId: crew[0]!.id } }, 'vote at night');

    // The Compromised may target the Medic (any Crew-side player).
    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: medic.id } });
    expect(s.state.phase).toBe('night');
    s.expectRejected({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: medic.id } }, 'same pick again');

    // Changing the pick is allowed before the night resolves.
    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id } });
    // The Medic may protect themself or anyone alive.
    s.expectAccepted({ playerId: medic.id, type: 'PROTECT', payload: { targetId: medic.id } });
    expect(s.state.phase).toBe('day');
    expect(s.state.day).toEqual({
      attemptedCutId: crew[0]!.id,
      cutOffId: crew[0]!.id,
      blocked: false,
      scattered: false,
    });
  });

  it('resolves early once everyone has acted; protecting the cut-off player blocks the cut', () => {
    const s = started(6);
    const comp = byRole(s, 'compromised')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    const crew = byRole(s, 'crew');
    const t = s.now;

    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id }, now: t + 5_000 });
    expect(s.state.phase).toBe('night'); // medic has not acted yet
    s.expectAccepted({ playerId: medic.id, type: 'PROTECT', payload: { targetId: crew[0]!.id }, now: t + 8_000 });
    expect(s.state.phase).toBe('day');
    expect(s.state.day).toEqual({
      attemptedCutId: crew[0]!.id,
      cutOffId: null,
      blocked: true,
      scattered: false,
    });
    expect(s.deadline()).toBe(t + 8_000 + SIGNAL_DAY_MS);

    // The protected player is NOT cut off and can vote later.
    s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY', now: t + 9_000 });
    const view = s.playerView(crew[0]!.id) as { you: { cutOff: boolean }; vote: { eligible: boolean } };
    expect(view.you.cutOff).toBe(false);
    expect(view.vote.eligible).toBe(true);
  });

  it('if the Medic does nothing, the cut goes through at the 60s timeout', () => {
    const s = started(5);
    const comp = byRole(s, 'compromised')[0]!;
    const target = byRole(s, 'crew')[0]!;
    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: target.id } });
    expect(s.state.phase).toBe('night');

    const deadline = s.deadline()!;
    expect(deadline).toBe(1_000_000 + SIGNAL_NIGHT_MS);
    s.expectRejected({ type: 'TIMEOUT', now: deadline - 1 }, 'early timeout');
    s.expectAccepted({ type: 'TIMEOUT', now: deadline });
    expect(s.state.phase).toBe('day');
    expect(s.state.day!.cutOffId).toBe(target.id);
    expect(s.state.day!.blocked).toBe(false);
    expect(s.deadline()).toBe(deadline + SIGNAL_DAY_MS);
  });

  it('a night with no Compromised pick times out with nobody cut off', () => {
    const s = started(5);
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! });
    expect(s.state.phase).toBe('day');
    expect(s.state.day).toEqual({ attemptedCutId: null, cutOffId: null, blocked: false, scattered: true });
  });

  it('two Compromised must agree: disagreement means no cut, agreement means a cut', () => {
    const s = started(7, 202);
    const comps = byRole(s, 'compromised');
    const medic = byRole(s, 'medic')[0]!;
    const crew = byRole(s, 'crew');
    expect(comps).toHaveLength(2);

    s.expectAccepted({ playerId: comps[0]!.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id } });
    s.expectAccepted({ playerId: comps[1]!.id, type: 'PICK_TARGET', payload: { targetId: crew[1]!.id } });
    s.expectAccepted({ playerId: medic.id, type: 'PROTECT', payload: { targetId: crew[2]!.id } });
    expect(s.state.phase).toBe('night'); // still split
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! });
    expect(s.state.phase).toBe('day');
    expect(s.state.day).toEqual({ attemptedCutId: null, cutOffId: null, blocked: false, scattered: true });

    // Round 2: both converge on the same target.
    s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY' });
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! }); // vote timeout, nobody voted
    expect(s.state.phase).toBe('night');
    expect(s.state.round).toBe(2);
    expect(s.state.players.every((p) => p.alive)).toBe(true);

    s.expectAccepted({ playerId: comps[0]!.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id } });
    expect(s.state.phase).toBe('night');
    s.expectAccepted({ playerId: comps[1]!.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id } });
    expect(s.state.phase).toBe('night'); // medic still has to act
    s.expectAccepted({ playerId: medic.id, type: 'PROTECT', payload: { targetId: crew[2]!.id } });
    expect(s.state.phase).toBe('day');
    expect(s.state.day).toEqual({
      attemptedCutId: crew[0]!.id,
      cutOffId: crew[0]!.id,
      blocked: false,
      scattered: false,
    });
  });

  it('when the Medic is ejected, later nights have no protection', () => {
    const s = started(5);
    const medic = byRole(s, 'medic')[0]!;
    quietNightToVote(s);
    passVote(s, medic.id);
    expect(s.state.phase).toBe('night');
    expect(byRole(s, 'medic')).toHaveLength(0);
    expect(s.state.players.find((p) => p.id === medic.id)!.alive).toBe(false);

    const comp = byRole(s, 'compromised')[0]!;
    const target = aliveCrewSide(s)[0]!;
    // With no living Medic, the single Compromised's pick resolves the night immediately.
    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: target.id } });
    expect(s.state.phase).toBe('day');
    expect(s.state.day).toEqual({
      attemptedCutId: target.id,
      cutOffId: target.id,
      blocked: false,
      scattered: false,
    });
    s.expectRejected({ playerId: medic.id, type: 'PROTECT', payload: { targetId: target.id } }, 'dead medic');
  });
});

describe('Signal Lost — day and vote', () => {
  it('only the host can skip the day, and only from day; skip moves to a 30 second vote', () => {
    const s = started(5);
    const comp = byRole(s, 'compromised')[0]!;
    const crew = byRole(s, 'crew')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    s.expectRejected({ playerId: HOST_ID, type: 'SKIP_DAY' }, 'skip during night');

    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: crew.id } });
    s.expectAccepted({ playerId: medic.id, type: 'PROTECT', payload: { targetId: medic.id } });
    expect(s.state.phase).toBe('day');

    s.expectRejected({ playerId: crew.id, type: 'SKIP_DAY' }, 'player skipping day');
    s.expectRejected({ playerId: comp.id, type: 'SKIP_DAY' }, 'comp skipping day');
    const t = s.now;
    s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY', now: t + 1234 });
    expect(s.state.phase).toBe('vote');
    expect(s.deadline()).toBe(t + 1234 + SIGNAL_VOTE_MS);
    s.expectRejected({ playerId: HOST_ID, type: 'SKIP_DAY' }, 'skip during vote');
  });

  it('day times out to vote after 3 minutes', () => {
    const s = started(5);
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! });
    expect(s.state.phase).toBe('day');
    const dayDeadline = s.deadline()!;
    s.expectRejected({ type: 'TIMEOUT', now: dayDeadline - 1 });
    s.expectAccepted({ type: 'TIMEOUT', now: dayDeadline });
    expect(s.state.phase).toBe('vote');
    expect(s.deadline()).toBe(dayDeadline + SIGNAL_VOTE_MS);
  });

  it('the cut-off player cannot vote but stays alive and still counts', () => {
    const s = started(5);
    const comp = byRole(s, 'compromised')[0]!;
    const crew = byRole(s, 'crew');
    const medic = byRole(s, 'medic')[0]!;
    const cut = crew[0]!;
    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: cut.id } });
    s.expectAccepted({ playerId: medic.id, type: 'PROTECT', payload: { targetId: medic.id } }); // early resolve → day
    s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY' });
    expect(s.state.phase).toBe('vote');

    const view = s.playerView(cut.id) as {
      you: { alive: boolean; cutOff: boolean };
      vote: { eligible: boolean; totalVoters: number };
    };
    expect(view.you.alive).toBe(true);
    expect(view.you.cutOff).toBe(true);
    expect(view.vote.eligible).toBe(false);
    expect(view.vote.totalVoters).toBe(4);

    s.expectRejected({ playerId: cut.id, type: 'VOTE', payload: { targetId: comp.id } }, 'cut-off votes');
    expect(Object.keys(s.state.votes)).toHaveLength(0);
  });

  it('rejects invalid votes: self-votes, dead/unknown targets, votes outside the vote phase', () => {
    const s = started(5);
    const crew = byRole(s, 'crew')[0]!;
    const comp = byRole(s, 'compromised')[0]!;
    quietNightToVote(s);
    s.expectRejected({ playerId: crew.id, type: 'VOTE', payload: { targetId: crew.id } }, 'self vote');
    s.expectRejected({ playerId: crew.id, type: 'VOTE', payload: { targetId: 'ghost' } }, 'ghost vote');
    s.expectRejected({ playerId: 'ghost', type: 'VOTE', payload: { targetId: comp.id } }, 'ghost voter');
    s.expectRejected({ playerId: crew.id, type: 'VOTE', payload: {} }, 'missing target');
    s.expectAccepted({ playerId: crew.id, type: 'VOTE', payload: { targetId: comp.id } });
    s.expectRejected({ playerId: crew.id, type: 'VOTE', payload: { targetId: comp.id } }, 'same vote again');
  });

  it('players may change their vote until everyone has voted; changing does not double count', () => {
    const s = started(5);
    const crew = byRole(s, 'crew');
    const comp = byRole(s, 'compromised')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    quietNightToVote(s);

    s.expectAccepted({ playerId: crew[0]!.id, type: 'VOTE', payload: { targetId: comp.id } });
    s.expectAccepted({ playerId: crew[1]!.id, type: 'VOTE', payload: { targetId: comp.id } });
    s.expectAccepted({ playerId: crew[0]!.id, type: 'VOTE', payload: { targetId: crew[1]!.id } });
    expect(s.state.votes[crew[0]!.id]).toBe(crew[1]!.id);
    expect(s.state.votes[comp.id]).toBeUndefined();

    // 3 votes for the Compromised once the last voter (the Compromised themself) votes.
    s.expectAccepted({ playerId: crew[2]!.id, type: 'VOTE', payload: { targetId: comp.id } });
    expect(s.state.phase).toBe('vote');
    s.expectAccepted({ playerId: medic.id, type: 'VOTE', payload: { targetId: comp.id } });
    expect(s.state.phase).toBe('vote');
    s.expectAccepted({ playerId: comp.id, type: 'VOTE', payload: { targetId: crew[0]!.id } });
    expect(s.state.phase).toBe('over');
    expect(s.state.lastVote).toMatchObject({ ejectedId: comp.id, role: 'compromised', tie: false });
  });

  it('a tied vote ejects nobody and moves to the next night, keeping everyone alive', () => {
    const s = started(5);
    const crew = byRole(s, 'crew');
    const comp = byRole(s, 'compromised')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    quietNightToVote(s);
    const voters = eligibleVoters(s);
    expect(voters).toHaveLength(5);

    // 2 votes for crew[0], 2 for crew[1], 1 for crew[2].
    s.expectAccepted({ playerId: comp.id, type: 'VOTE', payload: { targetId: crew[0]!.id } });
    s.expectAccepted({ playerId: medic.id, type: 'VOTE', payload: { targetId: crew[0]!.id } });
    s.expectAccepted({ playerId: crew[0]!.id, type: 'VOTE', payload: { targetId: crew[1]!.id } });
    s.expectAccepted({ playerId: crew[2]!.id, type: 'VOTE', payload: { targetId: crew[1]!.id } });
    expect(s.state.phase).toBe('vote');
    s.expectAccepted({ playerId: crew[1]!.id, type: 'VOTE', payload: { targetId: crew[2]!.id } });

    expect(s.state.phase).toBe('night');
    expect(s.state.round).toBe(2);
    expect(s.state.players.every((p) => p.alive)).toBe(true);
    expect(s.state.lastVote).toMatchObject({ ejectedId: null, role: null, tie: true });
    expect(s.state.lastVote!.tally).toEqual([
      { targetId: crew[0]!.id, count: 2 },
      { targetId: crew[1]!.id, count: 2 },
      { targetId: crew[2]!.id, count: 1 },
    ]);
    expect(s.over()).toBeNull();
  });

  it('vote timeout resolves whatever votes are in: a single vote ejects, no votes ejects nobody', () => {
    const s = started(5);
    const crew = byRole(s, 'crew');
    const comp = byRole(s, 'compromised')[0]!;
    quietNightToVote(s);
    s.expectAccepted({ playerId: crew[0]!.id, type: 'VOTE', payload: { targetId: crew[1]!.id } });
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! });
    expect(s.state.phase).toBe('night');
    expect(s.state.players.find((p) => p.id === crew[1]!.id)!.alive).toBe(false);
    expect(s.state.lastVote).toMatchObject({ ejectedId: crew[1]!.id, role: 'crew', tie: false });

    // Next round: nobody votes at all, vote timeout ejects nobody without marking a tie.
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! });
    s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY' });
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! });
    expect(s.state.round).toBe(3);
    expect(s.state.players.find((p) => p.id === comp.id)!.alive).toBe(true);
    expect(s.state.lastVote).toMatchObject({ ejectedId: null, role: null, tie: false });
  });
});

describe('Signal Lost — win conditions', () => {
  it('Crew win as soon as every Compromised is ejected, and the ejected role is revealed', () => {
    const s = started(5);
    const comp = byRole(s, 'compromised')[0]!;
    const crew = byRole(s, 'crew')[0]!;
    const hostBefore = s.hostView() as { players: Record<string, unknown>[] };
    expect(hostBefore.players.every((p) => !('role' in p))).toBe(true);

    quietNightToVote(s);
    passVote(s, comp.id);

    expect(s.over()).toEqual({
      winner: 'crew',
      detail: expect.stringMatching(/Compromised/i),
    });
    expect(s.state.phase).toBe('over');
    expect(s.state.deadline).toBeNull();
    expect(s.deadline()).toBeNull();
    expect(s.state.lastVote).toMatchObject({ ejectedId: comp.id, role: 'compromised' });

    const host = s.hostView() as { players: { id: string; role?: SignalRole }[]; canSkip: boolean };
    expect(host.canSkip).toBe(false);
    expect(host.players.find((p) => p.id === comp.id)!.role).toBe('compromised');

    const view = s.playerView(crew.id) as { rolesRevealed: boolean; winner: string };
    expect(view.rolesRevealed).toBe(true);
    expect(view.winner).toBe('crew');

    // Terminal: further intents are pure no-ops.
    s.expectRejected({ playerId: HOST_ID, type: 'SKIP_DAY' });
    s.expectRejected({ playerId: crew.id, type: 'VOTE', payload: { targetId: comp.id } });
    s.expectRejected({ type: 'TIMEOUT', now: s.now + 999_999 });
  });

  it('Crew must eject BOTH Compromised in a 7+ player game', () => {
    const s = started(8, 303);
    const comps = byRole(s, 'compromised');
    expect(comps).toHaveLength(2);

    quietNightToVote(s);
    passVote(s, comps[0]!.id);
    expect(s.over()).toBeNull();
    expect(s.state.phase).toBe('night');
    expect(s.state.round).toBe(2);

    quietNightToVote(s);
    passVote(s, comps[1]!.id);
    expect(s.over()?.winner).toBe('crew');
  });

  it('Compromised win when their count equals the remaining Crew-side players', () => {
    const s = started(5);
    const comp = byRole(s, 'compromised')[0]!;
    const crewSide = () => s.state.players.filter((p) => p.alive && p.role !== 'compromised');

    // Eject two Crew-side players: 1 Compromised vs 2 Crew-side → still playing.
    for (let round = 0; round < 2; round++) {
      quietNightToVote(s);
      passVote(s, crewSide()[0]!.id);
      expect(s.over()).toBeNull();
      expect(s.state.phase).toBe('night');
      expect(s.deadline()).toBe(s.now + SIGNAL_NIGHT_MS);
    }
    expect(byRole(s, 'compromised')).toHaveLength(1);
    expect(crewSide()).toHaveLength(2);

    // Eject the third: 1 Compromised vs 1 Crew-side (the Medic counts on the Crew side) → Compromised win.
    quietNightToVote(s);
    const lastCrewSide = crewSide()[0]!;
    passVote(s, lastCrewSide.id);
    expect(s.over()).toEqual({
      winner: 'compromised',
      detail: expect.stringMatching(/Compromised/i),
    });
    expect(s.state.phase).toBe('over');
    expect(byRole(s, 'compromised')).toHaveLength(1);
    expect(s.state.players.find((p) => p.id === comp.id)!.alive).toBe(true);
  });

  it('with 2 Compromised, parity is 2 vs 2 remaining Crew-side players', () => {
    const s = started(7, 77);
    const comps = byRole(s, 'compromised');
    const crewSide = () => s.state.players.filter((p) => p.alive && p.role !== 'compromised');
    expect(comps).toHaveLength(2);
    expect(crewSide()).toHaveLength(5);

    for (let round = 0; round < 2; round++) {
      quietNightToVote(s);
      passVote(s, crewSide()[0]!.id);
      expect(s.over()).toBeNull();
    }
    expect(crewSide()).toHaveLength(3);

    quietNightToVote(s);
    passVote(s, crewSide()[0]!.id);
    expect(s.over()?.winner).toBe('compromised');
    expect(crewSide()).toHaveLength(2);
  });
});

describe('Signal Lost — private views and leaks', () => {
  it('hides roles: living players learn only their own role, the host learns none', () => {
    const s = started(7, 505);
    const [comp1, comp2] = byRole(s, 'compromised');
    const medic = byRole(s, 'medic')[0]!;
    const crew = byRole(s, 'crew')[0]!;

    // Crew and Medic must not learn who the Compromised are.
    s.assertHiddenFrom(crew.id, '"compromised"', 'crew view at night');
    s.assertHiddenFrom(crew.id, '"medic"', 'crew view at night');
    s.assertHiddenFrom(medic.id, '"compromised"', 'medic view at night');
    // Compromised must not learn who the Medic is.
    s.assertHiddenFrom(comp1!.id, '"medic"', 'compromised view at night');
    s.assertHiddenFrom(comp2!.id, '"medic"', 'compromised view at night');
    // Host view reveals no roles at all while the game is running.
    s.assertHiddenFromHost('"role"', 'host view during night');
    s.assertHiddenFromHost('"medic"', 'host view during night');
    s.assertHiddenFromHost('"compromised"', 'host view during night');

    const crewView = s.playerView(crew.id) as { players: Record<string, unknown>[]; you: { role: SignalRole } };
    expect(crewView.you.role).toBe('crew');
    expect(crewView.players.every((p) => !('role' in p))).toBe(true);

    const compView = s.playerView(comp1!.id) as {
      night: { teammates: { id: string; name: string; pick: string | null }[] };
    };
    expect(compView.night.teammates.map((t) => t.id)).toEqual([comp2!.id]);
  });

  it('Compromised see each other and each other’s picks, but never the Medic’s protect', () => {
    const s = started(7, 606);
    const [comp1, comp2] = byRole(s, 'compromised');
    const medic = byRole(s, 'medic')[0]!;
    const crew = byRole(s, 'crew');

    s.expectAccepted({ playerId: comp1!.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id } });
    const comp2Before = s.viewJson(comp2!.id);
    const comp1Before = s.viewJson(comp1!.id);
    const crewBefore = s.viewJson(crew[0]!.id);
    const hostBefore = s.hostViewJson();

    const comp2View = s.playerView(comp2!.id) as {
      night: { teammates: { id: string; pick: string | null }[]; yourPick: string | null; canAct: boolean };
    };
    expect(comp2View.night.canAct).toBe(true);
    expect(comp2View.night.yourPick).toBeNull();
    expect(comp2View.night.teammates).toEqual([{ id: comp1!.id, name: comp1!.name, alive: true, pick: crew[0]!.id }]);

    // Medic protects someone. Nothing about it may show up in anyone else's view or on the host board.
    s.expectAccepted({ playerId: medic.id, type: 'PROTECT', payload: { targetId: crew[1]!.id } });
    expect(s.state.phase).toBe('night');
    expect(s.viewJson(comp2!.id)).toBe(comp2Before);
    expect(s.viewJson(comp1!.id)).toBe(comp1Before);
    expect(s.viewJson(crew[0]!.id)).toBe(crewBefore);
    expect(s.hostViewJson()).toBe(hostBefore);

    // Non-Medic views carry no protect field; non-Compromised views carry no picks/teammates.
    for (const viewer of [comp1!, comp2!, crew[0]!, crew[1]!]) {
      const view = s.playerView(viewer.id) as { night: Record<string, unknown> };
      expect(view.night).not.toHaveProperty('protect');
    }
    for (const viewer of [crew[0]!, crew[1]!, medic]) {
      const view = s.playerView(viewer.id) as { night: Record<string, unknown> };
      expect(view.night).not.toHaveProperty('teammates');
      expect(view.night).not.toHaveProperty('picksSubmitted');
      expect(view.night).not.toHaveProperty('picks');
    }
    expect(s.hostViewJson()).not.toContain('"picks"');

    // The Medic sees only their own protect choice, no Compromised information.
    const medicView = s.playerView(medic.id) as { night: { yourPick: string | null; canAct: boolean } };
    expect(medicView.night.canAct).toBe(true);
    expect(medicView.night.yourPick).toBe(crew[1]!.id);
  });

  it('day and vote views hide other players’ ballots until the result is public', () => {
    const s = started(5);
    const crew = byRole(s, 'crew');
    const comp = byRole(s, 'compromised')[0]!;
    quietNightToVote(s);

    s.expectAccepted({ playerId: crew[0]!.id, type: 'VOTE', payload: { targetId: comp.id } });
    const other = s.playerView(crew[1]!.id) as {
      vote: { votedIds: string[]; yourVote: string | null; eligible: boolean };
    };
    expect(other.vote.votedIds).toEqual([crew[0]!.id]);
    expect(other.vote.yourVote).toBeNull();
    expect(other.vote.eligible).toBe(true);
    expect(other.vote.yourVote).toBeNull();
    expect((other as unknown as Record<string, unknown>)).not.toHaveProperty('votes');

    const own = s.playerView(crew[0]!.id) as { vote: { yourVote: string | null } };
    expect(own.vote.yourVote).toBe(comp.id);

    // Host board shows who has voted, never for whom.
    const host = s.hostView() as { vote: { votedNames: string[]; votedIds: string[] } };
    expect(host.vote.votedNames).toEqual([crew[0]!.name]);
    expect(s.hostViewJson()).not.toContain('"votes"');

    // The cut-off player's day view is public, and they cannot vote.
    const hostDay = s.hostView() as { day: { cutOffName: string | null } | null };
    expect(hostDay.day).not.toBeNull();
  });

  it('ejected players become spectators who can see every role, while living players still cannot', () => {
    const s = started(5);
    const crew = byRole(s, 'crew');
    const comp = byRole(s, 'compromised')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    quietNightToVote(s);
    passVote(s, crew[0]!.id);
    expect(s.state.phase).toBe('night');

    const dead = s.playerView(crew[0]!.id) as {
      spectator: boolean;
      rolesRevealed: boolean;
      players: { id: string; role?: SignalRole }[];
      you: { alive: boolean; role: SignalRole };
    };
    expect(dead.spectator).toBe(true);
    expect(dead.rolesRevealed).toBe(true);
    expect(dead.you.alive).toBe(false);
    expect(dead.you.role).toBe('crew');
    expect(dead.players.find((p) => p.id === comp.id)!.role).toBe('compromised');
    expect(dead.players.find((p) => p.id === medic.id)!.role).toBe('medic');

    // Ejected players can no longer act.
    s.expectRejected({ playerId: crew[0]!.id, type: 'VOTE', payload: { targetId: comp.id } });

    // The living still see no roles.
    const living = s.playerView(crew[1]!.id) as { players: Record<string, unknown>[] };
    expect(living.players.every((p) => !('role' in p))).toBe(true);
    s.assertHiddenFrom(crew[1]!.id, '"compromised"');
    s.assertHiddenFrom(crew[1]!.id, '"medic"');
    s.assertHiddenFromHost('"compromised"');
    s.assertHiddenFromHost('"medic"');

    // Host sees the revealed ejection result, but no other roles.
    const host = s.hostView() as {
      lastVote: { ejectedName: string | null; role: SignalRole | null; tie: boolean };
      players: Record<string, unknown>[];
    };
    expect(host.lastVote).toMatchObject({ ejectedName: crew[0]!.name, role: 'crew', tie: false });
    expect(host.players.every((p) => !('role' in p))).toBe(true);
  });
});
