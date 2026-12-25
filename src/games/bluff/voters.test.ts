import { describe, expect, it } from 'vitest';
import { GameSession } from '../harness';
import { HOST_ID } from '../types';
import {
  bluff,
  bluffHostView,
  bluffPlayerView,
  type BluffState,
} from './index';

type S = GameSession<BluffState>;

function started(n = 4, seed = 11): S {
  const s = new GameSession(bluff, n, seed);
  s.begin();
  return s;
}

function answerers(s: S) {
  return s.state.players.filter((p) => p.id !== s.state.readerId);
}

function submitAll(s: S): void {
  answerers(s).forEach((p, index) => {
    s.expectAccepted({
      playerId: p.id,
      type: 'SUBMIT_FAKE',
      payload: { text: `Made up answer ${index + 1}` },
    });
  });
  expect(s.state.phase).toBe('voting');
}

describe('Bluff — ballots remaining', () => {
  it('exposes remainingVoters in player and host views while voting', () => {
    const s = started();
    const readerId = s.state.readerId;
    submitAll(s);
    const voters = answerers(s);
    expect(voters).toHaveLength(3);

    for (const p of s.state.players) {
      const view = bluffPlayerView(s.state, p.id);
      expect(view.phase).toBe('voting');
      expect(view.voterCount).toBe(3);
      expect(view.votedIds).toEqual([]);
      expect(view.remainingVoters).toBe(3);
    }
    expect(bluffHostView(s.state)).toMatchObject({
      phase: 'voting',
      voterCount: 3,
      votedCount: 0,
      remainingVoters: 3,
      votedNames: [],
    });

    // First ballot lands.
    const first = voters[0]!;
    const options = s.state.options!;
    const pick = options.find((o) => o.authorId !== first.id && o.authorId !== null)!;
    s.expectAccepted({ playerId: first.id, type: 'VOTE', payload: { optionId: pick.id } });
    expect(s.state.phase).toBe('voting');

    expect(bluffPlayerView(s.state, first.id)).toMatchObject({
      votedIds: [first.id],
      remainingVoters: 2,
      yourVote: pick.id,
    });
    expect(bluffPlayerView(s.state, voters[1]!.id)).toMatchObject({
      votedIds: [first.id],
      remainingVoters: 2,
      yourVote: null,
    });
    expect(bluffPlayerView(s.state, readerId)).toMatchObject({
      votedIds: [first.id],
      remainingVoters: 2,
    });
    expect(bluffHostView(s.state)).toMatchObject({
      votedCount: 1,
      remainingVoters: 2,
      votedNames: [first.name],
    });

    // Once everyone has voted the round scores: zero ballots remain.
    const remaining = voters.slice(1);
    for (const voter of remaining) {
      const option = s.state.options!.find((o) => o.authorId !== voter.id)!;
      s.expectAccepted({ playerId: voter.id, type: 'VOTE', payload: { optionId: option.id } });
    }
    expect(['reveal', 'over']).toContain(s.state.phase);
    for (const p of s.state.players) {
      expect(bluffPlayerView(s.state, p.id)).toMatchObject({ votedIds: [], remainingVoters: 0 });
    }
    expect(bluffHostView(s.state)).toMatchObject({ votedCount: 0, remainingVoters: 0 });
  });

  it('reports zero ballots out before the voting phase starts', () => {
    const s = started(3);
    expect(s.state.phase).toBe('answering');
    const answerer = answerers(s)[0]!;
    expect(bluffPlayerView(s.state, answerer.id)).toMatchObject({
      phase: 'answering',
      votedIds: [],
      remainingVoters: 0,
      voterCount: 2,
    });
    expect(bluffHostView(s.state)).toMatchObject({ remainingVoters: 0, votedCount: 0 });
  });

  it('keeps the host-advance contract: reveal is shown to the reader and host before next round', () => {
    const s = started(3);
    submitAll(s);
    const voters = answerers(s);
    const truth = s.state.options!.find((o) => o.authorId === null)!;
    for (const voter of voters) {
      s.expectAccepted({ playerId: voter.id, type: 'VOTE', payload: { optionId: truth.id } });
    }
    expect(s.state.phase).toBe('reveal');
    const readerView = bluffPlayerView(s.state, s.state.readerId);
    expect(readerView.reveal).not.toBeNull();
    expect(readerView.voterCount).toBe(2);
    expect(readerView.remainingVoters).toBe(0);
    const host = bluffHostView(s.state);
    expect(host.reveal?.truthVoterIds.sort()).toEqual(voters.map((p) => p.id).sort());
    expect(host.canAdvance).toBe(true);

    s.expectAccepted({ playerId: HOST_ID, type: 'NEXT_ROUND' });
    expect(s.state.phase).toBe('answering');
    expect(bluffHostView(s.state).remainingVoters).toBe(0);
  });
});
