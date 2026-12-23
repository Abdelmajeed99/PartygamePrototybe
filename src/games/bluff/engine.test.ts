import { describe, expect, it } from 'vitest';
import { GameSession } from '../harness';
import { mulberry32 } from '../util';
import { HOST_ID, SYSTEM_ID } from '../types';
import {
  BLUFF_FAKE_POINTS,
  BLUFF_MAX_FAKE_LENGTH,
  BLUFF_QUESTIONS,
  BLUFF_READER_BONUS,
  BLUFF_TARGET_SCORE,
  BLUFF_TRUTH_POINTS,
  bluff,
  bluffHostView,
  bluffIsOver,
  bluffPlayerView,
  createBluff,
  reduceBluff,
  type BluffPlayerView,
  type BluffState,
} from './index';

type S = GameSession<BluffState>;

function started(n = 3, seed = 11): S {
  const s = new GameSession(bluff, n, seed);
  s.begin();
  return s;
}

function answerers(s: S) {
  return s.state.players.filter((p) => p.id !== s.state.readerId);
}

function currentQuestion(s: S) {
  return BLUFF_QUESTIONS[s.state.questionOrder[s.state.questionCursor]!]!;
}

function optionIdFor(s: S, authorId: string | null): string {
  const option = s.state.options?.find((o) => o.authorId === authorId);
  if (!option) throw new Error(`No option for author ${String(authorId)}`);
  return option.id;
}

/** Submits one fake per non-Reader (defaults are distinct and never equal to the truth). */
function submitFakes(s: S, texts?: Record<string, string>): Record<string, string> {
  const values: Record<string, string> = {};
  answerers(s).forEach((p, index) => {
    const text = texts?.[p.id] ?? `Made-up answer ${index + 1} (${p.name})`;
    values[p.id] = text;
    s.expectAccepted({ playerId: p.id, type: 'SUBMIT_FAKE', payload: { text } }, `${p.name} submits fake`);
  });
  return values;
}

/** Finishes the current round so it reaches reveal or over. `pick` maps voter -> option id. */
function finishVoting(s: S, pick: (voterId: string) => string): void {
  for (const voter of answerers(s)) {
    const optionId = pick(voter.id);
    s.expectAccepted({ playerId: voter.id, type: 'VOTE', payload: { optionId } }, `${voter.name} votes`);
  }
}

describe('Bluff — question bank', () => {
  it('ships at least 60 real questions with unique prompts and non-empty answers', () => {
    expect(BLUFF_QUESTIONS.length).toBeGreaterThanOrEqual(60);
    const prompts = new Set(BLUFF_QUESTIONS.map((q) => q.question.toLowerCase()));
    expect(prompts.size).toBe(BLUFF_QUESTIONS.length);
    for (const q of BLUFF_QUESTIONS) {
      expect(q.question.trim().length).toBeGreaterThan(8);
      expect(q.answer.trim().length).toBeGreaterThan(0);
    }
  });
});

describe('Bluff — setup and phases', () => {
  it('create is seat-safe, starts untimed and un-started, with zero scores and a Reader in the room', () => {
    const s = new GameSession(bluff, 4, 21);
    expect(s.state.started).toBe(false);
    expect(s.state.players.map((p) => p.score)).toEqual([0, 0, 0, 0]);
    expect(s.state.players.some((p) => p.id === s.state.readerId)).toBe(true);
    expect(s.deadline()).toBeNull();

    const reader = s.state.readerId;
    const other = s.state.players.find((p) => p.id !== reader)!;
    s.expectRejected({ playerId: other.id, type: 'SUBMIT_FAKE', payload: { text: 'x' } });
    s.expectRejected({ playerId: other.id, type: 'VOTE', payload: { optionId: 'o0' } });
    s.expectRejected({ playerId: HOST_ID, type: 'NEXT_ROUND' });
    s.expectRejected({ type: 'TIMEOUT', now: s.now + 10_000_000 });

    s.begin();
    expect(s.state.started).toBe(true);
    expect(s.state.phase).toBe('answering');
    expect(s.state.round).toBe(1);
    expect(s.deadline()).toBeNull();
    expect(bluff.phaseDeadline!(s.state)).toBeNull();
  });

  it('every seat gets a distinct, valid playerView; people know who the Reader is and the Reader knows the truth', () => {
    const s = started(5, 22);
    const truth = currentQuestion(s).answer;
    for (const p of s.state.players) {
      const view = s.playerView(p.id) as BluffPlayerView;
      expect(view.game).toBe('bluff');
      expect(view.phase).toBe('answering');
      expect(view.readerId).toBe(s.state.readerId);
      expect(view.question?.question).toBe(currentQuestion(s).question);
      expect(view.players).toHaveLength(5);
      if (p.id === s.state.readerId) {
        expect(view.you?.isReader).toBe(true);
        expect(view.question?.answer).toBe(truth);
        expect(view.canAnswer).toBe(false);
      } else {
        expect(view.you?.isReader).toBe(false);
        expect(view.question).not.toHaveProperty('answer');
        expect(view.canAnswer).toBe(true);
      }
    }
  });
});

describe('Bluff — answering', () => {
  it('only non-Readers submit one fake each; Reader and duplicate submissions are rejected', () => {
    const s = started(4, 31);
    const reader = s.state.readerId;
    const people = answerers(s);

    s.expectRejected({ playerId: reader, type: 'SUBMIT_FAKE', payload: { text: 'Reader tries' } }, 'reader fake');
    s.expectRejected({ playerId: people[0]!.id, type: 'SUBMIT_FAKE', payload: { text: '   ' } }, 'empty');
    s.expectRejected(
      { playerId: people[0]!.id, type: 'SUBMIT_FAKE', payload: { text: 'x'.repeat(BLUFF_MAX_FAKE_LENGTH + 1) } },
      'too long',
    );
    s.expectRejected({ playerId: people[0]!.id, type: 'SUBMIT_FAKE', payload: { text: currentQuestion(s).answer } }, 'truth');
    s.expectRejected(
      { playerId: people[0]!.id, type: 'SUBMIT_FAKE', payload: { text: `  ${currentQuestion(s).answer.toUpperCase()}  ` } },
      'truth with whitespace/case',
    );
    s.expectRejected({ playerId: people[0]!.id, type: 'SUBMIT_FAKE', payload: {} }, 'missing text');

    s.expectAccepted({ playerId: people[0]!.id, type: 'SUBMIT_FAKE', payload: { text: '  A   spaced   fake ' } });
    expect(s.state.answers[people[0]!.id]).toBe('A spaced fake');
    expect(s.state.phase).toBe('answering');
    s.expectRejected({ playerId: people[0]!.id, type: 'SUBMIT_FAKE', payload: { text: 'Second try' } }, 'second fake');
    s.expectRejected({ playerId: people[1]!.id, type: 'SUBMIT_FAKE', payload: { text: 'a spaced fake' } }, 'duplicate fake');
    s.expectRejected({ playerId: people[1]!.id, type: 'VOTE', payload: { optionId: 'o0' } }, 'vote during answering');

    s.expectAccepted({ playerId: people[1]!.id, type: 'SUBMIT_FAKE', payload: { text: 'Another fake' } });
    expect(s.state.phase).toBe('answering');
    expect(s.state.options).toBeNull();

    s.expectAccepted({ playerId: people[2]!.id, type: 'SUBMIT_FAKE', payload: { text: 'Third fake' } });
    expect(s.state.phase).toBe('voting');
    expect(s.state.options).toHaveLength(4); // 3 fakes + the truth
    expect(s.state.options!.map((o) => o.id)).toEqual(['o0', 'o1', 'o2', 'o3']);
    expect(s.state.options!.filter((o) => o.authorId === null)).toHaveLength(1);
    expect(s.state.options!.find((o) => o.authorId === null)!.text).toBe(currentQuestion(s).answer);
    expect(s.state.options!.map((o) => o.text).sort()).toEqual(
      ['A spaced fake', 'Another fake', 'Third fake', currentQuestion(s).answer].sort(),
    );
    for (const person of people) {
      expect(s.state.options!.some((o) => o.text === s.state.answers[person.id])).toBe(true);
    }
    // The truth can land in any slot: it is shuffled, not appended.
    expect(s.state.votes).toEqual({});
  });

  it('shuffling uses the rng argument and is deterministic for a given seed', () => {
    const run = (seed: number) => {
      const s = started(3, seed);
      const [a, b] = answerers(s);
      s.expectAccepted({ playerId: a!.id, type: 'SUBMIT_FAKE', payload: { text: 'Fake one' } });
      s.expectAccepted({ playerId: b!.id, type: 'SUBMIT_FAKE', payload: { text: 'Fake two' } });
      return s.state.options!.map((o) => o.text);
    };
    expect(run(5)).toEqual(run(5));
    const layouts = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) layouts.add(run(seed).join('|'));
    expect(layouts.size).toBeGreaterThan(1);
  });
});

describe('Bluff — voting and scoring', () => {
  it('validates votes: Reader cannot vote, nobody can vote their own fake, choices can change until all votes are in', () => {
    const s = started(4, 41);
    const texts = submitFakes(s);
    const people = answerers(s);
    const [b, c, d] = people;

    s.expectRejected({ playerId: s.state.readerId, type: 'VOTE', payload: { optionId: optionIdFor(s, b!.id) } }, 'reader votes');
    s.expectRejected({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, b!.id) } }, 'own fake');
    s.expectRejected({ playerId: b!.id, type: 'VOTE', payload: { optionId: 'nope' } }, 'unknown option');
    s.expectRejected({ playerId: b!.id, type: 'VOTE', payload: {} }, 'missing option');
    s.expectRejected({ playerId: 'ghost', type: 'VOTE', payload: { optionId: optionIdFor(s, null) } }, 'ghost voter');
    s.expectRejected({ playerId: b!.id, type: 'SUBMIT_FAKE', payload: { text: 'late fake' } }, 'fake during voting');

    s.expectAccepted({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, c!.id) } });
    expect(s.state.votes[b!.id]).toBe(optionIdFor(s, c!.id));
    expect(s.state.phase).toBe('voting');
    s.expectRejected({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, c!.id) } }, 'same vote twice');

    // Changing a vote replaces the old one.
    s.expectAccepted({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, d!.id) } });
    expect(s.state.votes[b!.id]).toBe(optionIdFor(s, d!.id));
    expect(s.state.votes[c!.id]).toBeUndefined();
    expect(texts[b!.id]).toBe('Made-up answer 1 (Ben)');
  });

  it('scores 1000 per vote on a fake and 500 for finding the truth; no bonus when the truth is found', () => {
    const s = started(4, 51);
    const people = answerers(s);
    const [b, c, d] = people;
    submitFakes(s);

    // C and D vote for B's fake; B finds the truth. (Total 3 voters.)
    s.expectAccepted({ playerId: c!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, b!.id) } });
    s.expectAccepted({ playerId: d!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, b!.id) } });
    expect(s.state.phase).toBe('voting');
    s.expectAccepted({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, null) } });

    expect(s.state.phase).toBe('reveal');
    expect(s.over()).toBeNull();
    const scores = Object.fromEntries(s.state.players.map((p) => [p.id, p.score]));
    expect(scores[b!.id]).toBe(2 * BLUFF_FAKE_POINTS + BLUFF_TRUTH_POINTS); // 2500
    expect(scores[c!.id]).toBe(0);
    expect(scores[d!.id]).toBe(0);
    expect(scores[s.state.readerId]).toBe(0);

    const result = s.state.lastRound!;
    expect(result.readerBonus).toBe(false);
    expect(result.truth).toBe(currentQuestion(s).answer);
    expect(result.truthVoterIds).toEqual([b!.id]);
    expect(result.truthVoterNames).toEqual([b!.name]);
    const truthOption = result.options.find((o) => o.isTruth)!;
    expect(truthOption.authorId).toBeNull();
    expect(truthOption.voterNames).toEqual([b!.name]);
    const fakeB = result.options.find((o) => o.authorId === b!.id)!;
    expect(fakeB.voterNames.sort()).toEqual([c!.name, d!.name].sort());
    expect(Object.fromEntries(result.points.map((p) => [p.playerId, p.points]))).toEqual({
      [s.state.readerId]: 0,
      [b!.id]: 2500,
      [c!.id]: 0,
      [d!.id]: 0,
    });
  });

  it('gives the Reader 500 when nobody finds the truth, and 1000 for every vote a fake receives', () => {
    const s = started(4, 61);
    const reader = s.state.readerId;
    const [b, c, d] = answerers(s);
    submitFakes(s);

    // B votes C's fake, C votes B's fake, D votes C's fake. Nobody finds the truth.
    s.expectAccepted({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, c!.id) } });
    s.expectAccepted({ playerId: c!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, b!.id) } });
    s.expectAccepted({ playerId: d!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, c!.id) } });

    expect(s.state.phase).toBe('reveal');
    const scores = Object.fromEntries(s.state.players.map((p) => [p.id, p.score]));
    expect(scores[reader]).toBe(BLUFF_READER_BONUS);
    expect(scores[b!.id]).toBe(BLUFF_FAKE_POINTS);
    expect(scores[c!.id]).toBe(2 * BLUFF_FAKE_POINTS);
    expect(scores[d!.id]).toBe(0);
    expect(s.state.lastRound!.readerBonus).toBe(true);
    expect(s.state.lastRound!.truthVoterIds).toEqual([]);
    expect(s.over()).toBeNull();
  });

  it('a vote timeout does not exist; voting only ends when every non-Reader has voted', () => {
    const s = started(3, 71);
    const [a, b] = answerers(s);
    submitFakes(s);
    s.expectAccepted({ playerId: a!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, null) } });
    expect(s.state.phase).toBe('voting');
    expect(bluff.phaseDeadline!(s.state)).toBeNull();
    s.expectRejected({ type: 'TIMEOUT', now: s.now + 10_000_000 });
    s.expectRejected({ playerId: HOST_ID, type: 'NEXT_ROUND' }, 'advance before reveal');
    s.expectAccepted({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, a!.id) } });
    expect(s.state.phase).toBe('reveal');
  });
});

describe('Bluff — rounds, Reader rotation and winning', () => {
  it('only the host advances from reveal; the Reader rotates in seat order and scores persist', () => {
    const s = started(4, 81);
    const order = s.state.players.map((p) => p.id);
    const seenQuestions = new Set<number>();
    let expectedReader = s.state.readerId;

    for (let round = 1; round <= 5; round++) {
      expect(s.state.phase).toBe('answering');
      expect(s.state.round).toBe(round);
      expect(s.state.readerId).toBe(expectedReader);
      seenQuestions.add(s.state.questionOrder[s.state.questionCursor]!);

      const people = answerers(s);
      submitFakes(s);
      // Everyone votes for the first other person's fake unless that is their own; vary to avoid hitting 5000 early.
      finishVoting(s, (voterId) => {
        const fakeAuthor = people.find((p) => p.id !== voterId)!;
        return optionIdFor(s, fakeAuthor.id);
      });
      if (s.over()) break;
      expect(s.state.phase).toBe('reveal');

      const scoresBefore = s.state.players.map((p) => p.score);
      const previousReader = s.state.readerId;
      s.expectRejected({ playerId: answerers(s)[0]!.id, type: 'NEXT_ROUND' }, 'player advances');
      s.expectAccepted({ playerId: HOST_ID, type: 'NEXT_ROUND' });
      expect(s.state.phase).toBe('answering');
      expect(s.state.round).toBe(round + 1);
      expect(s.state.answers).toEqual({});
      expect(s.state.options).toBeNull();
      expect(s.state.votes).toEqual({});
      expect(s.state.lastRound).toBeNull();
      expect(s.state.players.map((p) => p.score)).toEqual(scoresBefore);
      expectedReader = order[(order.indexOf(previousReader) + 1) % order.length]!;
    }
    expect(seenQuestions.size).toBeGreaterThanOrEqual(3);
    // No question repeats within a single pass through the shuffled bank.
    const firstCycle = s.state.questionOrder.slice(0, s.state.questionOrder.length);
    expect(new Set(firstCycle).size).toBe(BLUFF_QUESTIONS.length);
  });

  it('rejects NEXT_ROUND from a player, the system, or outside the reveal phase', () => {
    const s = started(3, 91);
    const player = s.state.players[0]!;
    s.expectRejected({ playerId: player.id, type: 'NEXT_ROUND' });
    s.expectRejected({ playerId: SYSTEM_ID, type: 'NEXT_ROUND' });
    submitFakes(s);
    s.expectRejected({ playerId: HOST_ID, type: 'NEXT_ROUND' }, 'during voting');
  });

  it('reaches 5000 and ends with a real winner; the final round reveal is still shown', () => {
    const s = started(3, 131);
    const target = s.state.players.find((p) => p.id !== s.state.readerId)!; // Ben, first non-reader
    let rounds = 0;

    while (!s.over() && rounds < 20) {
      rounds++;
      const people = answerers(s);
      submitFakes(s);
      const truthOption = optionIdFor(s, null);
      if (people.some((p) => p.id === target.id)) {
        // Target votes the truth; the other non-reader votes the target's fake → target +1500.
        const other = people.find((p) => p.id !== target.id)!;
        const votes: Record<string, string> = {
          [target.id]: truthOption,
          [other.id]: optionIdFor(s, target.id),
        };
        finishVoting(s, (voterId) => votes[voterId]!);
      } else {
        // Target is the Reader: nobody finds the truth → Reader bonus +500 for the target.
        const [a, b] = people;
        finishVoting(s, (voterId) => optionIdFor(s, voterId === a!.id ? b!.id : a!.id));
      }
      if (s.over()) break;
      expect(s.state.phase).toBe('reveal');
      s.expectAccepted({ playerId: HOST_ID, type: 'NEXT_ROUND' });
    }

    const over = s.over();
    expect(over).not.toBeNull();
    expect(over!.winner).toBe(target.id);
    expect(over!.detail).toContain(target.name);
    expect(s.state.phase).toBe('over');
    expect(s.state.players.find((p) => p.id === target.id)!.score).toBeGreaterThanOrEqual(BLUFF_TARGET_SCORE);
    expect(s.deadline()).toBeNull();

    // Final round reveal stays visible on host + player views.
    const host = s.hostView() as { reveal: unknown; canAdvance: boolean; winnerId: string; winnerName: string; detail: string };
    expect(host.reveal).not.toBeNull();
    expect(host.canAdvance).toBe(false);
    expect(host.winnerId).toBe(target.id);
    expect(host.winnerName).toBe(target.name);
    expect(host.detail).toBe(over!.detail);
    const view = s.playerView(target.id) as BluffPlayerView;
    expect(view.reveal).not.toBeNull();
    expect(view.winnerId).toBe(target.id);
    expect(view.detail).toBe(over!.detail);

    // Terminal: nothing changes the state anymore.
    s.expectRejected({ playerId: HOST_ID, type: 'NEXT_ROUND' });
    s.expectRejected({ playerId: target.id, type: 'SUBMIT_FAKE', payload: { text: 'x' } });
  });

  it('highest score wins when several players cross 5000 in the same round; exact ties go to the earliest seat', () => {
    const rng = mulberry32(7);
    const players = [
      { id: 'p1', name: 'Ava' },
      { id: 'p2', name: 'Ben' },
      { id: 'p3', name: 'Cleo' },
    ];
    let state = createBluff(players, rng);
    state = reduceBluff(state, { playerId: SYSTEM_ID, type: 'BEGIN', payload: { now: 1 } }, rng);
    const reader = state.readerId;
    // Bench the shuffle: make Ava the Reader for this constructed scenario.
    state = { ...state, readerId: 'p1', players: state.players };
    const [p2, p3] = players.filter((p) => p.id !== 'p1');

    // Give both non-readers 4500 points before the round.
    state = {
      ...state,
      players: state.players.map((p) => (p.id === 'p2' || p.id === 'p3' ? { ...p, score: 4500 } : p)),
    };
    state = reduceBluff(
      state,
      { playerId: p2!.id, type: 'SUBMIT_FAKE', payload: { text: 'Fake from Ben' } },
      rng,
    );
    state = reduceBluff(
      state,
      { playerId: p3!.id, type: 'SUBMIT_FAKE', payload: { text: 'Fake from Cleo' } },
      mulberry32(999),
    );
    const benOption = state.options!.find((o) => o.authorId === 'p2')!;
    const cleoOption = state.options!.find((o) => o.authorId === 'p3')!;
    // Ben votes Cleo's fake and Cleo votes Ben's fake: both gain 1000 (nobody finds the truth, so the Reader gets 500).
    expect(benOption.id).not.toBe(cleoOption.id);
    state = reduceBluff(state, { playerId: 'p2', type: 'VOTE', payload: { optionId: cleoOption.id } }, rng);
    state = reduceBluff(state, { playerId: 'p3', type: 'VOTE', payload: { optionId: benOption.id } }, rng);

    // Both non-readers are tied on 5500; Ben sits earlier than Cleo, so Ben wins.
    const over = bluffIsOver(state);
    expect(over).not.toBeNull();
    expect(over!.winner).toBe('p2');
    expect(over!.detail).toContain('5500');
    expect(state.players.map((p) => p.score)).toEqual([500, 5500, 5500]);
    expect(state.phase).toBe('over');
    expect(reader).toBeTruthy();
  });
});

describe('Bluff — views, leaks and reveal', () => {
  it('during answering, nobody but the Reader sees the truth, and fakes stay private to their author', () => {
    const s = started(4, 141);
    const truth = currentQuestion(s).answer;
    const reader = s.state.readerId;
    const [b, c, d] = answerers(s);

    for (const p of [b!, c!, d!]) {
      const view = s.playerView(p.id) as BluffPlayerView;
      expect(view.question?.question).toBe(currentQuestion(s).question);
      expect(view.question).not.toHaveProperty('answer');
      expect(s.viewJson(p.id)).not.toContain('"answer"');
      if (truth.length >= 6) s.assertHiddenFrom(p.id, truth, 'truth during answering');
    }
    s.assertHiddenFromHost('"answer"', 'host during answering');
    expect((s.playerView(reader) as BluffPlayerView).question?.answer).toBe(truth);

    const secretFake = 'Zebra unicorn secret 42';
    s.expectAccepted({ playerId: b!.id, type: 'SUBMIT_FAKE', payload: { text: secretFake } });
    expect((s.playerView(b!.id) as BluffPlayerView).yourAnswer).toBe(secretFake);
    s.assertHiddenFrom(c!.id, secretFake, 'fake B from C');
    s.assertHiddenFrom(d!.id, secretFake, 'fake B from D');
    s.assertHiddenFrom(reader, secretFake, 'fake B from Reader');
    s.assertHiddenFromHost(secretFake, 'fake B on host');

    // Answers are not in views as a map either.
    for (const viewer of [c!.id, d!.id, reader]) {
      const view = s.playerView(viewer) as unknown as Record<string, unknown>;
      expect(view).not.toHaveProperty('answers');
      expect(view).not.toHaveProperty('questionOrder');
      expect(view).not.toHaveProperty('questionCursor');
      expect(view.options).toBeNull();
    }
    expect(s.hostViewJson()).not.toContain('"answers"');
    expect(s.hostViewJson()).not.toContain('"questionOrder"');
    expect((s.hostView() as { options: unknown }).options).toBeNull();
    expect((s.hostView() as { submittedNames: string[] }).submittedNames).toEqual([b!.name]);
  });

  it('during voting, options carry no authors or truth markers; ballots stay private', () => {
    const s = started(4, 151);
    const truth = currentQuestion(s).answer;
    const [b, c, d] = answerers(s);
    submitFakes(s);

    for (const p of [b!, c!, d!]) {
      const view = s.playerView(p.id) as BluffPlayerView & { question: { question: string; answer?: string } };
      expect(view.question).not.toHaveProperty('answer');
      expect(view.reveal).toBeNull();
      expect(view.options).toHaveLength(4);
      for (const option of view.options!) {
        expect(Object.keys(option).sort()).toEqual(['id', 'isOwnFake', 'selected', 'text']);
      }
      expect(view.options!.filter((o) => o.isOwnFake)).toHaveLength(1);
      expect(view.options!.find((o) => o.isOwnFake)!.text).toBe(s.state.answers[p.id]);
      expect(JSON.stringify(view)).not.toContain('"authorId"');
      expect(JSON.stringify(view)).not.toContain('"isTruth"');
      expect(JSON.stringify(view)).not.toContain('"votes"');
    }
    // Reader still knows the truth but sees no authors/truth markers in the shared option list.
    const readerView = s.playerView(s.state.readerId) as BluffPlayerView;
    expect(readerView.question?.answer).toBe(truth);
    expect(readerView.options![0]).not.toHaveProperty('authorId');
    expect(readerView.options![0]).not.toHaveProperty('isTruth');
    expect(readerView.canVote).toBe(false);
    s.assertHiddenFromHost('"authorId"');
    s.assertHiddenFromHost('"isTruth"');
    s.assertHiddenFromHost('"truth"');
    s.assertHiddenFromHost('"readerBonus"');

    // Host board shows the shuffled options only.
    const host = s.hostView() as { options: Record<string, unknown>[]; reveal: unknown; canAdvance: boolean };
    expect(host.options).toHaveLength(4);
    expect(host.options.every((o) => Object.keys(o).sort().join(',') === 'id,text')).toBe(true);
    expect(host.reveal).toBeNull();
    expect(host.canAdvance).toBe(false);

    // Cast one ballot: other players learn WHO voted, not WHAT they chose.
    const chosen = optionIdFor(s, c!.id);
    s.expectAccepted({ playerId: b!.id, type: 'VOTE', payload: { optionId: chosen } });
    const other = s.playerView(c!.id) as BluffPlayerView;
    expect(other.votedIds).toEqual([b!.id]);
    expect(other.yourVote).toBeNull();
    expect(other.options!.every((o) => !o.selected)).toBe(true);
    expect((s.playerView(b!.id) as BluffPlayerView).yourVote).toBe(chosen);
    const hostVoting = s.hostView() as { votedNames: string[]; reveal: unknown };
    expect(hostVoting.votedNames).toEqual([b!.name]);
    expect(hostVoting.reveal).toBeNull();
    expect(s.hostViewJson()).not.toContain('"votes"');
  });

  it('reveal shows the truth, authors, voters and points to everyone, and clears on the next round', () => {
    const s = started(4, 161);
    const [b, c, d] = answerers(s);
    submitFakes(s);
    s.expectAccepted({ playerId: b!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, null) } });
    s.expectAccepted({ playerId: c!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, b!.id) } });
    s.expectAccepted({ playerId: d!.id, type: 'VOTE', payload: { optionId: optionIdFor(s, null) } });

    const host = s.hostView() as {
      phase: string;
      reveal: { options: { isTruth: boolean; authorId: string | null; authorName: string | null }[]; truthVoters: unknown };
      canAdvance: boolean;
    };
    expect(s.state.phase).toBe('reveal');
    expect(host.phase).toBe('reveal');
    expect(host.canAdvance).toBe(true);
    expect(host.reveal.options.filter((o) => o.isTruth)).toHaveLength(1);
    expect(host.reveal.options.map((o) => o.authorId).filter((a) => a !== null).sort()).toEqual(
      [b!.id, c!.id, d!.id].sort(),
    );
    expect(host.reveal.options.find((o) => o.authorId === b!.id)!.authorName).toBe(b!.name);
    expect(host.reveal).toHaveProperty('truthVoterNames');
    expect(host.reveal).toHaveProperty('truthVoterIds');

    for (const p of s.state.players) {
      const view = s.playerView(p.id) as BluffPlayerView;
      expect(view.phase).toBe('reveal');
      expect(view.reveal).not.toBeNull();
      expect(view.question?.answer).toBe(currentQuestion(s).answer);
      expect(view.reveal!.options.filter((o) => o.isTruth)).toHaveLength(1);
      expect(view.reveal!.readerBonus).toBe(false);
      expect(view.canAnswer).toBe(false);
      expect(view.canVote).toBe(false);
      expect(view.options).toBeNull();
    }

    s.expectAccepted({ playerId: HOST_ID, type: 'NEXT_ROUND' });
    expect((s.hostView() as { reveal: unknown }).reveal).toBeNull();
    const nextTruth = currentQuestion(s).answer;
    for (const p of answerers(s)) {
      const view = s.playerView(p.id) as BluffPlayerView;
      expect(view.question).not.toHaveProperty('answer');
      if (nextTruth.length >= 6) s.assertHiddenFrom(p.id, nextTruth, 'new round truth');
    }
  });

  it('playerView/hostView for an unknown seat never throws and leaks nothing', () => {
    const s = started(3, 171);
    const ghost = bluffPlayerView(s.state, 'ghost') as BluffPlayerView;
    expect(ghost.you).toBeNull();
    expect(ghost.question).not.toHaveProperty('answer');
    expect(ghost.canAnswer).toBe(false);
    expect(() => bluffHostView(s.state)).not.toThrow();
  });
});
