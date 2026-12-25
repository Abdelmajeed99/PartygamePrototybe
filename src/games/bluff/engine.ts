import { LOCALE_CODES, localeBluffQuestions, t, type LocaleCode } from '../../i18n';
import {
  HOST_ID,
  SYSTEM_ID,
  type GameAction,
  type GameOver,
  type GamePlayer,
} from '../types';
import { normalizeText, shuffle } from '../util';
import { BLUFF_QUESTIONS, type BluffQuestion } from './questions';

export const BLUFF_TARGET_SCORE = 5000;
export const BLUFF_FAKE_POINTS = 1000;
export const BLUFF_TRUTH_POINTS = 500;
export const BLUFF_READER_BONUS = 500;
export const BLUFF_MAX_FAKE_LENGTH = 120;

export type BluffPhase = 'answering' | 'voting' | 'reveal' | 'over';

export interface BluffPlayer {
  id: string;
  name: string;
  score: number;
}

export interface BluffOption {
  id: string;
  text: string;
  /** null means the real answer. */
  authorId: string | null;
}

export interface BluffRoundResult {
  round: number;
  question: string;
  truth: string;
  truthOptionId: string;
  options: {
    id: string;
    text: string;
    isTruth: boolean;
    authorId: string | null;
    authorName: string | null;
    voterIds: string[];
    voterNames: string[];
  }[];
  truthVoterIds: string[];
  truthVoterNames: string[];
  readerBonus: boolean;
  points: { playerId: string; name: string; points: number; score: number }[];
}

export interface BluffState {
  phase: BluffPhase;
  started: boolean;
  /** 0 before BEGIN, then 1-based. */
  round: number;
  players: BluffPlayer[];
  readerId: string;
  /** Indices into BLUFF_QUESTIONS, shuffled at create / when exhausted. */
  questionOrder: number[];
  questionCursor: number;
  answers: Record<string, string>;
  options: BluffOption[] | null;
  votes: Record<string, string>;
  lastRound: BluffRoundResult | null;
  winnerId: string | null;
  detail: string | null;
}

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

function currentQuestionIndex(state: BluffState): number {
  return state.questionOrder[state.questionCursor]!;
}

function currentQuestion(state: BluffState): BluffQuestion {
  return BLUFF_QUESTIONS[currentQuestionIndex(state)]!;
}

/** Localized content for the same question slot; English is the canonical fallback. */
function localizedQuestionForIndex(index: number, locale: LocaleCode): BluffQuestion {
  const english = BLUFF_QUESTIONS[index]!;
  if (locale === 'en') return english;
  return localeBluffQuestions(locale)?.[index] ?? english;
}

function localizedCurrentQuestion(state: BluffState, locale: LocaleCode): BluffQuestion {
  return localizedQuestionForIndex(currentQuestionIndex(state), locale);
}

/** Every locale's real answer for this slot, so the truth is rejected as a fake in any language. */
function answerVariantsForIndex(index: number): string[] {
  const variants = new Set<string>([BLUFF_QUESTIONS[index]!.answer]);
  for (const code of LOCALE_CODES) {
    const localized = localeBluffQuestions(code)?.[index];
    if (localized) variants.add(localized.answer);
  }
  return [...variants];
}

function nonReaders(state: BluffState): BluffPlayer[] {
  return state.players.filter((p) => p.id !== state.readerId);
}

function nameOf(players: BluffPlayer[], id: string, locale: LocaleCode = 'en'): string {
  return players.find((p) => p.id === id)?.name ?? t(locale, 'common.unknown');
}

function localizeRound(
  round: BluffRoundResult,
  state: BluffState,
  locale: LocaleCode,
): BluffRoundResult {
  if (locale === 'en') return round;
  const question = localizedCurrentQuestion(state, locale);
  return {
    ...round,
    question: question.question,
    truth: question.answer,
    options: round.options.map((o) => (o.isTruth ? { ...o, text: question.answer } : o)),
  };
}

function localizedDetail(state: BluffState, locale: LocaleCode): string | null {
  if (!state.detail) return null;
  if (!state.winnerId) return state.detail;
  const winner = state.players.find((p) => p.id === state.winnerId);
  if (!winner) return state.detail;
  return t(locale, 'bluff.winDetail', { name: winner.name, score: winner.score });
}

/* ------------------------------------------------------------------ */
/* Transitions                                                         */
/* ------------------------------------------------------------------ */

function begin(state: BluffState): BluffState {
  if (state.started) return state;
  return {
    ...state,
    started: true,
    round: 1,
    phase: 'answering',
    answers: {},
    options: null,
    votes: {},
    lastRound: null,
  };
}

function submitFake(state: BluffState, action: GameAction, rng: () => number): BluffState {
  if (!state.started || state.phase !== 'answering') return state;
  const actor = state.players.find((p) => p.id === action.playerId);
  if (!actor || actor.id === state.readerId) return state;
  if (state.answers[actor.id] !== undefined) return state;

  const raw = (action.payload as { text?: unknown } | undefined)?.text;
  if (typeof raw !== 'string') return state;
  const text = raw.trim().replace(/\s+/g, ' ');
  if (text.length === 0 || text.length > BLUFF_MAX_FAKE_LENGTH) return state;

  const question = currentQuestion(state);
  const normalized = normalizeText(text);
  if (answerVariantsForIndex(currentQuestionIndex(state)).some((a) => normalizeText(a) === normalized)) {
    return state;
  }
  if (Object.values(state.answers).some((a) => normalizeText(a) === normalized)) return state;

  const answers = { ...state.answers, [actor.id]: text };
  const answerers = nonReaders(state);
  const allIn = answerers.every((p) => answers[p.id] !== undefined);
  if (!allIn) return { ...state, answers };

  // Shuffle fakes and truth together, then label positions o0..oN so ids never hint at the truth.
  const pool: { text: string; authorId: string | null }[] = [
    ...answerers.map((p) => ({ text: answers[p.id]!, authorId: p.id })),
    { text: question.answer, authorId: null },
  ];
  const options: BluffOption[] = shuffle(pool, rng).map((o, index) => ({
    id: `o${index}`,
    text: o.text,
    authorId: o.authorId,
  }));
  return { ...state, answers, options, votes: {}, phase: 'voting' };
}

function castVote(state: BluffState, action: GameAction): BluffState {
  if (!state.started || state.phase !== 'voting' || !state.options) return state;
  const voter = state.players.find((p) => p.id === action.playerId);
  if (!voter || voter.id === state.readerId) return state;
  const optionId = (action.payload as { optionId?: unknown } | undefined)?.optionId;
  if (typeof optionId !== 'string') return state;
  const option = state.options.find((o) => o.id === optionId);
  if (!option) return state;
  if (option.authorId === voter.id) return state;
  if (state.votes[voter.id] === optionId) return state;

  const votes = { ...state.votes, [voter.id]: optionId };
  const voters = nonReaders(state);
  const allVoted = voters.every((p) => votes[p.id] !== undefined);
  if (!allVoted) return { ...state, votes };
  return scoreRound({ ...state, votes });
}

function scoreRound(state: BluffState): BluffState {
  const question = currentQuestion(state);
  const options = state.options!;
  const voters = nonReaders(state);
  const truthOption = options.find((o) => o.authorId === null)!;

  const votersByOption = new Map<string, string[]>();
  const points: Record<string, number> = {};
  for (const p of state.players) points[p.id] = 0;

  for (const voter of voters) {
    const optionId = state.votes[voter.id];
    if (!optionId) continue;
    const list = votersByOption.get(optionId) ?? [];
    list.push(voter.id);
    votersByOption.set(optionId, list);
  }

  for (const option of options) {
    if (option.authorId !== null) {
      const count = votersByOption.get(option.id)?.length ?? 0;
      points[option.authorId] = (points[option.authorId] ?? 0) + count * BLUFF_FAKE_POINTS;
    }
  }

  const truthVoters = votersByOption.get(truthOption.id) ?? [];
  for (const id of truthVoters) {
    points[id] = (points[id] ?? 0) + BLUFF_TRUTH_POINTS;
  }
  const readerBonus = truthVoters.length === 0;
  if (readerBonus) {
    points[state.readerId] = (points[state.readerId] ?? 0) + BLUFF_READER_BONUS;
  }

  const players: BluffPlayer[] = state.players.map((p) => ({
    ...p,
    score: p.score + (points[p.id] ?? 0),
  }));

  const lastRound: BluffRoundResult = {
    round: state.round,
    question: question.question,
    truth: question.answer,
    truthOptionId: truthOption.id,
    options: options.map((o) => {
      const voterIds = votersByOption.get(o.id) ?? [];
      return {
        id: o.id,
        text: o.text,
        isTruth: o.authorId === null,
        authorId: o.authorId,
        authorName: o.authorId ? nameOf(players, o.authorId) : null,
        voterIds,
        voterNames: voterIds.map((id) => nameOf(players, id)),
      };
    }),
    truthVoterIds: truthVoters,
    truthVoterNames: truthVoters.map((id) => nameOf(players, id)),
    readerBonus,
    points: state.players.map((p) => ({
      playerId: p.id,
      name: p.name,
      points: points[p.id] ?? 0,
      score: players.find((q) => q.id === p.id)!.score,
    })),
  };

  // First to 5000 wins. If several cross it in the same round, the highest score wins;
  // an exact tie goes to the earliest seat in the room.
  let top = players[0]!;
  for (const p of players) {
    if (p.score > top.score) top = p;
  }
  const hasWinner = top.score >= BLUFF_TARGET_SCORE;

  return {
    ...state,
    players,
    lastRound,
    phase: hasWinner ? 'over' : 'reveal',
    winnerId: hasWinner ? top.id : null,
    detail: hasWinner ? `${top.name} wins with ${top.score} points!` : null,
  };
}

function nextRound(state: BluffState, rng: () => number): BluffState {
  const readerIndex = state.players.findIndex((p) => p.id === state.readerId);
  const nextReader = state.players[(readerIndex + 1) % state.players.length]!;

  let questionOrder = state.questionOrder;
  let cursor = state.questionCursor + 1;
  if (cursor >= questionOrder.length) {
    const previous = questionOrder[state.questionCursor]!;
    const fresh = shuffle(questionOrder, rng);
    if (fresh.length > 1 && fresh[0] === previous) {
      const tmp = fresh[0]!;
      fresh[0] = fresh[1]!;
      fresh[1] = tmp;
    }
    questionOrder = fresh;
    cursor = 0;
  }

  return {
    ...state,
    round: state.round + 1,
    phase: 'answering',
    readerId: nextReader.id,
    questionOrder,
    questionCursor: cursor,
    answers: {},
    options: null,
    votes: {},
    lastRound: null,
  };
}

export function reduceBluff(
  state: BluffState,
  action: GameAction,
  rng: () => number,
): BluffState {
  switch (action.type) {
    case 'BEGIN': {
      if (action.playerId !== SYSTEM_ID) return state;
      return begin(state);
    }
    case 'SUBMIT_FAKE':
      return submitFake(state, action, rng);
    case 'VOTE':
      return castVote(state, action);
    case 'NEXT_ROUND': {
      if (action.playerId !== HOST_ID) return state;
      if (!state.started || state.phase !== 'reveal') return state;
      return nextRound(state, rng);
    }
    default:
      return state;
  }
}

export function createBluff(players: GamePlayer[], rng: () => number): BluffState {
  const firstReader = shuffle(players, rng)[0]!;
  const questionOrder = shuffle(
    BLUFF_QUESTIONS.map((_, index) => index),
    rng,
  );
  return {
    phase: 'answering',
    started: false,
    round: 0,
    players: players.map((p) => ({ id: p.id, name: p.name, score: 0 })),
    readerId: firstReader.id,
    questionOrder,
    questionCursor: 0,
    answers: {},
    options: null,
    votes: {},
    lastRound: null,
    winnerId: null,
    detail: null,
  };
}

export function bluffIsOver(state: BluffState, locale: LocaleCode = 'en'): GameOver | null {
  if (!state.winnerId || !state.detail) return null;
  return { winner: state.winnerId, detail: localizedDetail(state, locale) ?? state.detail };
}

/** Bluff is untimed: there are no deadlines, the host advances from reveal to the next round. */
export function bluffPhaseDeadline(_state: BluffState): number | null {
  return null;
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export interface BluffPublicPlayer {
  id: string;
  name: string;
  score: number;
}

export interface BluffPlayerView {
  game: 'bluff';
  phase: BluffPhase;
  started: boolean;
  round: number;
  you: { id: string; name: string; score: number; isReader: boolean } | null;
  readerId: string;
  readerName: string;
  players: BluffPublicPlayer[];
  /** Truth is present ONLY for the Reader or once the round is revealed. */
  question: { question: string; answer?: string } | null;
  submittedIds: string[];
  answererCount: number;
  votedIds: string[];
  voterCount: number;
  /** Answerers who have not voted yet. */
  remainingVoters: number;
  yourAnswer: string | null;
  yourVote: string | null;
  options: { id: string; text: string; isOwnFake: boolean; selected: boolean }[] | null;
  canAnswer: boolean;
  canVote: boolean;
  reveal: BluffRoundResult | null;
  winnerId: string | null;
  winnerName: string | null;
  detail: string | null;
}

export function bluffPlayerView(
  state: BluffState,
  playerId: string,
  locale: LocaleCode = 'en',
): BluffPlayerView {
  const me = state.players.find((p) => p.id === playerId) ?? null;
  const isReader = Boolean(me && me.id === state.readerId);
  const answerers = nonReaders(state);
  const question = state.started ? localizedCurrentQuestion(state, locale) : null;
  const rawReveal = state.phase === 'reveal' || state.phase === 'over' ? state.lastRound : null;
  const reveal = rawReveal ? localizeRound(rawReveal, state, locale) : null;
  const canSeeTruth = isReader || reveal !== null;
  const votedIds =
    state.phase === 'voting' ? answerers.filter((p) => state.votes[p.id] !== undefined).map((p) => p.id) : [];
  // Ballots are only "out" while the voting phase is running.
  const remainingVoters = state.phase === 'voting' ? answerers.length - votedIds.length : 0;

  return {
    game: 'bluff',
    phase: state.phase,
    started: state.started,
    round: state.round,
    you: me ? { id: me.id, name: me.name, score: me.score, isReader } : null,
    readerId: state.readerId,
    readerName: nameOf(state.players, state.readerId, locale),
    players: state.players.map((p) => ({ id: p.id, name: p.name, score: p.score })),
    question: question
      ? canSeeTruth
        ? { question: question.question, answer: question.answer }
        : { question: question.question }
      : null,
    submittedIds: state.started
      ? answerers.filter((p) => state.answers[p.id] !== undefined).map((p) => p.id)
      : [],
    answererCount: answerers.length,
    votedIds,
    voterCount: answerers.length,
    remainingVoters,
    yourAnswer: me ? (state.answers[me.id] ?? null) : null,
    yourVote: me ? (state.votes[me.id] ?? null) : null,
    options:
      state.phase === 'voting' && state.options
        ? state.options.map((o) => ({
            id: o.id,
            text: o.authorId === null && question ? question.answer : o.text,
            isOwnFake: o.authorId === playerId,
            selected: state.votes[playerId] === o.id,
          }))
        : null,
    canAnswer:
      state.started && state.phase === 'answering' && Boolean(me) && !isReader && state.answers[playerId] === undefined,
    canVote: state.started && state.phase === 'voting' && Boolean(me) && !isReader,
    reveal,
    winnerId: state.winnerId,
    winnerName: state.winnerId ? nameOf(state.players, state.winnerId, locale) : null,
    detail: localizedDetail(state, locale),
  };
}

export interface BluffHostPlayer extends BluffPublicPlayer {
  isReader: boolean;
  submitted: boolean;
  voted: boolean;
}

export interface BluffHostView {
  game: 'bluff';
  phase: BluffPhase;
  started: boolean;
  round: number;
  readerId: string;
  readerName: string;
  players: BluffHostPlayer[];
  question: { question: string } | null;
  answererCount: number;
  submittedCount: number;
  submittedNames: string[];
  voterCount: number;
  votedCount: number;
  remainingVoters: number;
  votedNames: string[];
  options: { id: string; text: string }[] | null;
  reveal: BluffRoundResult | null;
  canAdvance: boolean;
  winnerId: string | null;
  winnerName: string | null;
  detail: string | null;
}

export function bluffHostView(state: BluffState, locale: LocaleCode = 'en'): BluffHostView {
  const question = state.started ? localizedCurrentQuestion(state, locale) : null;
  const answerers = nonReaders(state);
  const rawReveal = state.phase === 'reveal' || state.phase === 'over' ? state.lastRound : null;
  const reveal = rawReveal ? localizeRound(rawReveal, state, locale) : null;
  const submitted = answerers.filter((p) => state.answers[p.id] !== undefined);
  const voted = state.phase === 'voting' ? answerers.filter((p) => state.votes[p.id] !== undefined) : [];

  return {
    game: 'bluff',
    phase: state.phase,
    started: state.started,
    round: state.round,
    readerId: state.readerId,
    readerName: nameOf(state.players, state.readerId, locale),
    players: state.players.map((p) => ({
      id: p.id,
      name: p.name,
      score: p.score,
      isReader: p.id === state.readerId,
      submitted: state.answers[p.id] !== undefined,
      voted: state.phase === 'voting' && state.votes[p.id] !== undefined,
    })),
    question: question ? { question: question.question } : null,
    answererCount: answerers.length,
    submittedCount: submitted.length,
    submittedNames: submitted.map((p) => p.name),
    voterCount: answerers.length,
    votedCount: voted.length,
    remainingVoters: state.phase === 'voting' ? answerers.length - voted.length : 0,
    votedNames: voted.map((p) => p.name),
    options:
      state.phase === 'voting' && state.options
        ? state.options.map((o) => ({
            id: o.id,
            text: o.authorId === null && question ? question.answer : o.text,
          }))
        : null,
    reveal,
    canAdvance: state.started && state.phase === 'reveal',
    winnerId: state.winnerId,
    winnerName: state.winnerId ? nameOf(state.players, state.winnerId, locale) : null,
    detail: localizedDetail(state, locale),
  };
}

export { SYSTEM_ID };
