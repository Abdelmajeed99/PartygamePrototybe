import { describe, expect, it } from 'vitest';
import { t } from '../../i18n';
import { GameSession } from '../harness';
import { HOST_ID } from '../types';
import {
  SIGNAL_NIGHT_MS,
  signalHostView,
  signalLost,
  signalPlayerView,
  signalWinningPlayerIds,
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

function eligibleVoters(s: S): SignalPlayer[] {
  return s.state.players.filter((p) => p.alive && p.id !== s.state.day?.cutOffId);
}

/** Everyone who is allowed to vote votes for `targetId` (the target votes for `spareId`). */
function passVote(s: S, targetId: string): void {
  const voters = eligibleVoters(s).filter((p) => p.id !== targetId);
  const spare = s.state.players.find((p) => p.alive && p.id !== targetId)!;
  for (const voter of voters) {
    s.expectAccepted(
      { playerId: voter.id, type: 'VOTE', payload: { targetId } },
      `${voter.name} votes ${targetId}`,
    );
  }
  if (eligibleVoters(s).some((p) => p.id === targetId)) {
    s.expectAccepted(
      { playerId: targetId, type: 'VOTE', payload: { targetId: spare.id } },
      'target votes spare',
    );
  }
}

/** Night with no Compromised action: times out into a day, host skips to the vote. */
function quietNightToVote(s: S): void {
  s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! }, 'night timeout');
  expect(s.state.phase).toBe('day');
  s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY' }, 'host skips day');
  expect(s.state.phase).toBe('vote');
}

/** Ejects one Crew-side player during the vote, leaving the game at night of round 2. */
function ejectMedic(s: S): SignalPlayer {
  const medic = byRole(s, 'medic')[0]!;
  quietNightToVote(s);
  passVote(s, medic.id);
  expect(s.state.phase).toBe('night');
  expect(s.state.round).toBe(2);
  expect(s.state.players.find((p) => p.id === medic.id)!.alive).toBe(false);
  return medic;
}

describe('Signal Lost — ejected spectators and role reveal', () => {
  it('hides roles from an ejected spectator when revealEjected is off (the room default)', () => {
    const s = started(6);
    const medic = ejectMedic(s);
    const comp = byRole(s, 'compromised', false)[0]!;

    const hidden = signalPlayerView(s.state, medic.id, 'en', { revealEjected: false });
    expect(hidden.spectator).toBe(true);
    expect(hidden.rolesRevealed).toBe(false);
    expect(hidden.players.every((p) => p.role === undefined)).toBe(true);
    const serializedPlayers = JSON.stringify(hidden.players);
    expect(serializedPlayers).not.toContain('compromised');
    expect(serializedPlayers).not.toContain('medic');
    // A spectator cannot act at night, and no wait text leaks role identities.
    expect(hidden.night).toMatchObject({ canAct: false, yourPick: null, waitingOn: null });
    expect(hidden.night?.teammates).toBeUndefined();
    expect(hidden.you.id).toBe(medic.id);

    // Living seats never see roles either.
    const alive = signalPlayerView(s.state, comp.id, 'en', { revealEjected: false });
    expect(alive.spectator).toBe(false);
    expect(alive.rolesRevealed).toBe(false);
    expect(alive.players.every((p) => p.role === undefined)).toBe(true);
  });

  it('reveals roles to an ejected spectator when the host enables revealEjected', () => {
    const s = started(6);
    const medic = ejectMedic(s);
    const comp = byRole(s, 'compromised', false)[0]!;

    const shown = signalPlayerView(s.state, medic.id, 'en', { revealEjected: true });
    expect(shown.spectator).toBe(true);
    expect(shown.rolesRevealed).toBe(true);
    expect(shown.players.find((p) => p.id === comp.id)!.role).toBe('compromised');
    expect(shown.players.find((p) => p.id === medic.id)!.role).toBe('medic');
    expect(shown.players.every((p) => typeof p.role === 'string')).toBe(true);

    // Enabling the toggle never reveals roles to living players.
    const living = signalPlayerView(s.state, comp.id, 'en', { revealEjected: true });
    expect(living.spectator).toBe(false);
    expect(living.rolesRevealed).toBe(false);
    expect(living.players.every((p) => p.role === undefined)).toBe(true);
  });

  it('keeps the historical direct-caller default (spectators see roles unless told otherwise)', () => {
    const s = started(6);
    const medic = ejectMedic(s);
    const defaultCall = signalPlayerView(s.state, medic.id);
    const explicit = signalPlayerView(s.state, medic.id, 'en', { revealEjected: true });
    expect(defaultCall.rolesRevealed).toBe(true);
    expect(defaultCall).toEqual(explicit);
  });

  it('reveals roles to everyone once the game is over, even with revealEjected off', () => {
    const s = started(5);
    const comp = byRole(s, 'compromised')[0]!;
    quietNightToVote(s);
    passVote(s, comp.id);
    expect(s.state.phase).toBe('over');
    expect(s.state.winner).toBe('crew');

    for (const player of s.state.players) {
      const view = signalPlayerView(s.state, player.id, 'en', { revealEjected: false });
      expect(view.rolesRevealed).toBe(true);
      expect(view.players.find((p) => p.id === comp.id)!.role).toBe('compromised');
    }
    // A player who was ejected before the game ended also sees the reveal.
    const s2 = started(7);
    const comp2 = byRole(s2, 'compromised')[0]!;
    // Eject a first Compromised agent? No: eject a Crew member, then finish the game.
    const medic2 = byRole(s2, 'medic', false)[0]!;
    const crew2 = byRole(s2, 'crew', false)[0]!;
    quietNightToVote(s2);
    passVote(s2, crew2.id);
    expect(s2.state.phase).toBe('night');
    quietNightToVote(s2);
    passVote(s2, comp2.id);
    if (s2.state.phase !== 'over') {
      // 7 players have two Compromised agents; finish the second one.
      const otherComp = s2.state.players.find((p) => p.role === 'compromised' && p.alive)!;
      quietNightToVote(s2);
      passVote(s2, otherComp.id);
    }
    expect(s2.state.phase).toBe('over');
    expect(s2.state.winner).toBe('crew');
    const ejectedSeat = signalPlayerView(s2.state, crew2.id, 'en', { revealEjected: false });
    expect(ejectedSeat.spectator).toBe(true);
    expect(ejectedSeat.rolesRevealed).toBe(true);
    expect(ejectedSeat.players.every((p) => typeof p.role === 'string')).toBe(true);
    expect(medic2.id).toBeTruthy();
  });
});

describe('Signal Lost — night waiting text', () => {
  it('tells a living Crew member which night roles are still choosing, localized', () => {
    const s = started(6);
    const crew = byRole(s, 'crew')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    const comp = byRole(s, 'compromised')[0]!;

    const crewView = signalPlayerView(s.state, crew.id, 'en');
    expect(crewView.night?.waitingOn).toBe(t('en', 'signalPlayer.waitingOnBoth'));
    expect(crewView.night?.waitingOn).toBeTruthy();

    const arabic = signalPlayerView(s.state, crew.id, 'ar');
    expect(arabic.night?.waitingOn).toBe(t('ar', 'signalPlayer.waitingOnBoth'));
    expect(arabic.night?.waitingOn).not.toBe(crewView.night?.waitingOn);

    // The Medic and the Compromised already know their own role; no wait banner for them.
    expect(signalPlayerView(s.state, medic.id, 'en').night?.waitingOn).toBeNull();
    expect(signalPlayerView(s.state, comp.id, 'en').night?.waitingOn).toBeNull();
  });

  it('names only the Saboteurs or only the Medic when one of them is dead', () => {
    const s = started(6);
    const crew = byRole(s, 'crew')[0]!;
    const medic = byRole(s, 'medic')[0]!;
    const comp = byRole(s, 'compromised')[0]!;

    const noMedic: SignalLostState = {
      ...s.state,
      players: s.state.players.map((p) => (p.id === medic.id ? { ...p, alive: false } : p)),
    };
    expect(signalPlayerView(noMedic, crew.id, 'en').night?.waitingOn).toBe(
      t('en', 'signalPlayer.waitingOnSaboteurs'),
    );

    const noSaboteurs: SignalLostState = {
      ...s.state,
      players: s.state.players.map((p) => (p.id === comp.id ? { ...p, alive: false } : p)),
    };
    expect(signalPlayerView(noSaboteurs, crew.id, 'en').night?.waitingOn).toBe(
      t('en', 'signalPlayer.waitingOnMedic'),
    );

    const neither: SignalLostState = {
      ...s.state,
      players: s.state.players.map((p) =>
        p.id === comp.id || p.id === medic.id ? { ...p, alive: false } : p,
      ),
    };
    expect(signalPlayerView(neither, crew.id, 'en').night?.waitingOn).toBeNull();
  });

  it('does not change a Crew member’s night view when secret picks are made', () => {
    const s = started(6);
    const crew = byRole(s, 'crew');
    const watcher = crew[0]!;
    const target = crew[1]!;
    const comp = byRole(s, 'compromised')[0]!;

    const before = JSON.stringify(signalPlayerView(s.state, watcher.id, 'en'));
    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: target.id } });
    const afterPick = JSON.stringify(signalPlayerView(s.state, watcher.id, 'en'));
    expect(afterPick).toBe(before);
    expect(signalPlayerView(s.state, watcher.id, 'en').night?.waitingOn).toBe(
      t('en', 'signalPlayer.waitingOnBoth'),
    );
    // The Compromised's own pick is visible to them, not to Crew.
    expect(signalPlayerView(s.state, comp.id, 'en').night?.yourPick).toBe(target.id);
    expect(signalPlayerView(s.state, watcher.id, 'en').night?.yourPick).toBeNull();
  });

  it('shows no night text to an ejected spectator or outside the night phase', () => {
    const s = started(6);
    const medic = ejectMedic(s);
    const spectator = signalPlayerView(s.state, medic.id, 'en', { revealEjected: true });
    expect(spectator.night?.waitingOn).toBeNull();
    expect(spectator.night?.canAct).toBe(false);

    quietNightToVote(s);
    const crew = byRole(s, 'crew')[0]!;
    const voteView = signalPlayerView(s.state, crew.id, 'en');
    expect(voteView.night).toBeNull();
  });
});

describe('Signal Lost — ballots remaining', () => {
  it('counts down how many voters still have a ballot out for players and host', () => {
    const s = started(6);
    const crew = byRole(s, 'crew');
    quietNightToVote(s);
    expect(s.state.phase).toBe('vote');

    const first = signalPlayerView(s.state, crew[0]!.id, 'en');
    expect(first.vote).toMatchObject({
      eligible: true,
      votedIds: [],
      totalVoters: 6,
      remainingVoters: 6,
      yourVote: null,
    });
    expect(signalHostView(s.state, 'en').vote).toMatchObject({
      totalVoters: 6,
      remainingVoters: 6,
      votedIds: [],
    });

    s.expectAccepted({ playerId: crew[0]!.id, type: 'VOTE', payload: { targetId: crew[1]!.id } });
    expect(s.state.phase).toBe('vote');
    const voted = signalPlayerView(s.state, crew[0]!.id, 'en');
    expect(voted.vote).toMatchObject({
      votedIds: [crew[0]!.id],
      remainingVoters: 5,
      yourVote: crew[1]!.id,
    });
    const waiting = signalPlayerView(s.state, crew[1]!.id, 'en');
    expect(waiting.vote).toMatchObject({
      votedIds: [crew[0]!.id],
      remainingVoters: 5,
      yourVote: null,
    });
    expect(signalHostView(s.state, 'en').vote).toMatchObject({
      votedIds: [crew[0]!.id],
      eligibleIds: expect.arrayContaining([crew[0]!.id, crew[1]!.id]),
      remainingVoters: 5,
    });
  });

  it('excludes the player cut off during the day from the voter count', () => {
    const s = started(6);
    const crew = byRole(s, 'crew');
    const comp = byRole(s, 'compromised')[0]!;
    // Night 1: Compromised cuts crew[0], night times out into the day.
    s.expectAccepted({ playerId: comp.id, type: 'PICK_TARGET', payload: { targetId: crew[0]!.id } });
    s.expectAccepted({ type: 'TIMEOUT', now: s.deadline()! });
    expect(s.state.phase).toBe('day');
    expect(s.state.day?.cutOffId).toBe(crew[0]!.id);
    s.expectAccepted({ playerId: HOST_ID, type: 'SKIP_DAY' });

    expect(s.state.phase).toBe('vote');
    const cutOff = signalPlayerView(s.state, crew[0]!.id, 'en');
    expect(cutOff.vote).toMatchObject({ eligible: false, totalVoters: 5, remainingVoters: 5 });
    const alive = signalPlayerView(s.state, crew[1]!.id, 'en');
    expect(alive.vote).toMatchObject({ eligible: true, totalVoters: 5, remainingVoters: 5 });

    s.expectAccepted({ playerId: crew[1]!.id, type: 'VOTE', payload: { targetId: comp.id } });
    expect(signalHostView(s.state, 'en').vote?.remainingVoters).toBe(4);
  });
});

describe('Signal Lost — winning side attribution', () => {
  it('attributes a Crew win to every non-Compromised player, ejected or alive', () => {
    const s = started(6);
    const ejected = ejectMedic(s);
    const comp = byRole(s, 'compromised', false)[0]!;
    quietNightToVote(s);
    passVote(s, comp.id);
    expect(s.state.phase).toBe('over');
    const over = signalLost.isOver(s.state)!;
    expect(over.winner).toBe('crew');

    const winners = signalWinningPlayerIds(s.state, over);
    const expected = s.state.players.filter((p) => p.role !== 'compromised').map((p) => p.id);
    expect(winners.sort()).toEqual(expected.sort());
    expect(winners).toContain(ejected.id);
    expect(winners).not.toContain(comp.id);
    expect(signalLost.winningPlayerIds).toBe(signalWinningPlayerIds);
    expect(signalLost.winningPlayerIds!(s.state, over).sort()).toEqual(expected.sort());
  });

  it('attributes a Compromised win to the Compromised players only', () => {
    const s = started(7);
    const comps = byRole(s, 'compromised', false);
    expect(comps).toHaveLength(2);
    const winners = signalWinningPlayerIds(s.state, { winner: 'compromised', detail: 'win' });
    expect(winners.sort()).toEqual(comps.map((p) => p.id).sort());
    expect(signalWinningPlayerIds(s.state, { winner: 'nobody', detail: 'x' })).toEqual([]);
  });

  it('leaves the deadline null once over and keeps waitingOn text available in Arabic', () => {
    const s = started(5, 77);
    const comp = byRole(s, 'compromised')[0]!;
    const crew = byRole(s, 'crew')[0]!;
    const nightText = signalPlayerView(s.state, crew.id, 'ar').night?.waitingOn;
    expect(nightText).toBe(t('ar', 'signalPlayer.waitingOnBoth'));
    expect(s.deadline()).toBe(1_000_000 + SIGNAL_NIGHT_MS);

    quietNightToVote(s);
    passVote(s, comp.id);
    expect(s.state.phase).toBe('over');
    expect(s.deadline()).toBeNull();
    expect(signalLost.phaseDeadline?.(s.state)).toBeNull();
  });
});
