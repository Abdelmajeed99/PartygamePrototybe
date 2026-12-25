import { t, type LocaleCode } from '../../i18n';
import {
  HOST_ID,
  SYSTEM_ID,
  type GameAction,
  type GameOver,
  type GamePlayer,
  type GameViewOptions,
} from '../types';
import { actionNow, shuffle } from '../util';

export const SIGNAL_NIGHT_MS = 60_000;
export const SIGNAL_DAY_MS = 180_000;
export const SIGNAL_VOTE_MS = 30_000;

export type SignalRole = 'crew' | 'medic' | 'compromised';
export type SignalPhase = 'night' | 'day' | 'vote' | 'over';
export type SignalTeam = 'crew' | 'compromised';

export interface SignalPlayer {
  id: string;
  name: string;
  role: SignalRole;
  alive: boolean;
}

export interface SignalDayState {
  /** Who the Compromised tried to cut off (null when they did not agree). */
  attemptedCutId: string | null;
  /** Who is actually cut off for this round's vote (null when blocked / no agreement). */
  cutOffId: string | null;
  blocked: boolean;
  scattered: boolean;
}

export interface SignalVoteTally {
  targetId: string;
  count: number;
}

export interface SignalVoteResult {
  ejectedId: string | null;
  role: SignalRole | null;
  tie: boolean;
  tally: SignalVoteTally[];
}

export interface SignalLostState {
  phase: SignalPhase;
  started: boolean;
  round: number;
  players: SignalPlayer[];
  /** Night 1..n inputs. Only alive Compromised picks / alive Medic protect are meaningful. */
  night: {
    picks: Record<string, string>;
    protect: string | null;
  };
  /** Info produced by the night resolution, kept through day + vote of the same round. */
  day: SignalDayState | null;
  votes: Record<string, string>;
  lastVote: SignalVoteResult | null;
  deadline: number | null;
  winner: SignalTeam | null;
  detail: string | null;
}

/* ------------------------------------------------------------------ */
/* Pure helpers                                                        */
/* ------------------------------------------------------------------ */

export function compromisedCountFor(playerCount: number): number {
  return playerCount >= 7 ? 2 : 1;
}

function aliveCompromised(state: SignalLostState): SignalPlayer[] {
  return state.players.filter((p) => p.alive && p.role === 'compromised');
}

function aliveMedic(state: SignalLostState): SignalPlayer | undefined {
  return state.players.find((p) => p.alive && p.role === 'medic');
}

function eligibleVoters(state: SignalLostState): SignalPlayer[] {
  return state.players.filter((p) => p.alive && p.id !== state.day?.cutOffId);
}

function findPlayer(state: SignalLostState, id: string): SignalPlayer | undefined {
  return state.players.find((p) => p.id === id);
}

function roleLabel(role: SignalRole, locale: LocaleCode = 'en'): string {
  if (role === 'compromised') return t(locale, 'role.compromised');
  if (role === 'medic') return t(locale, 'role.medic');
  return t(locale, 'role.crew');
}

function localizedDetail(state: SignalLostState, locale: LocaleCode): string | null {
  if (!state.detail) return null;
  if (state.winner === 'crew') return t(locale, 'signal.detail.crewWins');
  if (state.winner === 'compromised') return t(locale, 'signal.detail.compromisedWins');
  return state.detail;
}

/* ------------------------------------------------------------------ */
/* Transitions                                                         */
/* ------------------------------------------------------------------ */

function begin(state: SignalLostState, now: number): SignalLostState {
  if (state.started) return state;
  return {
    ...state,
    started: true,
    phase: 'night',
    round: 1,
    night: { picks: {}, protect: null },
    day: null,
    votes: {},
    lastVote: null,
    deadline: now + SIGNAL_NIGHT_MS,
  };
}

function shouldResolveNightEarly(state: SignalLostState): boolean {
  const comps = aliveCompromised(state);
  if (comps.length === 0) return false;
  const picks = comps.map((p) => state.night.picks[p.id]);
  if (picks.some((p) => !p)) return false;
  const agreed = picks.every((p) => p === picks[0]);
  if (!agreed) return false;
  const medic = aliveMedic(state);
  if (medic && !state.night.protect) return false;
  return true;
}

function resolveNight(state: SignalLostState, now: number): SignalLostState {
  const comps = aliveCompromised(state);
  const picks = comps.map((p) => state.night.picks[p.id]).filter((p): p is string => Boolean(p));
  let attemptedCutId: string | null = null;
  let scattered = false;
  if (comps.length > 0) {
    if (picks.length === comps.length && picks.every((p) => p === picks[0])) {
      attemptedCutId = picks[0]!;
    } else {
      scattered = true;
    }
  }
  const medic = aliveMedic(state);
  const protect = medic ? state.night.protect : null;
  const blocked = attemptedCutId !== null && protect === attemptedCutId;
  const cutOffId = attemptedCutId !== null && !blocked ? attemptedCutId : null;

  return {
    ...state,
    phase: 'day',
    day: { attemptedCutId, cutOffId, blocked, scattered },
    votes: {},
    deadline: now + SIGNAL_DAY_MS,
  };
}

function startVote(state: SignalLostState, now: number): SignalLostState {
  return {
    ...state,
    phase: 'vote',
    votes: {},
    deadline: now + SIGNAL_VOTE_MS,
  };
}

function checkWinner(players: SignalPlayer[]): { winner: SignalTeam; detail: string } | null {
  const compAlive = players.filter((p) => p.alive && p.role === 'compromised').length;
  const crewAlive = players.filter((p) => p.alive && p.role !== 'compromised').length;
  if (compAlive === 0) {
    return {
      winner: 'crew',
      detail: 'Every Compromised agent has been ejected. Crew wins!',
    };
  }
  if (compAlive >= crewAlive) {
    return {
      winner: 'compromised',
      detail: 'The Compromised now equal or outnumber the crew. Compromised win!',
    };
  }
  return null;
}

function resolveVote(state: SignalLostState, now: number): SignalLostState {
  const voters = eligibleVoters(state);
  const counts = new Map<string, number>();
  for (const voter of voters) {
    const target = state.votes[voter.id];
    if (!target) continue;
    counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  const tally: SignalVoteTally[] = [...counts.entries()]
    .map(([targetId, count]) => ({ targetId, count }))
    .sort((a, b) => b.count - a.count || a.targetId.localeCompare(b.targetId));

  let ejectedId: string | null = null;
  let tie = false;
  if (tally.length > 0) {
    const top = tally[0]!.count;
    const leaders = tally.filter((t) => t.count === top);
    if (leaders.length === 1) ejectedId = leaders[0]!.targetId;
    else tie = true;
  }

  const ejected = ejectedId ? findPlayer(state, ejectedId) : undefined;
  const players = ejected
    ? state.players.map((p) => (p.id === ejected.id ? { ...p, alive: false } : p))
    : state.players;
  const lastVote: SignalVoteResult = {
    ejectedId: ejected ? ejected.id : null,
    role: ejected ? ejected.role : null,
    tie,
    tally,
  };

  const outcome = checkWinner(players);
  if (outcome) {
    return {
      ...state,
      players,
      lastVote,
      phase: 'over',
      deadline: null,
      winner: outcome.winner,
      detail: outcome.detail,
    };
  }

  return {
    ...state,
    players,
    lastVote,
    phase: 'night',
    round: state.round + 1,
    night: { picks: {}, protect: null },
    day: null,
    votes: {},
    deadline: now + SIGNAL_NIGHT_MS,
  };
}

function pickTarget(state: SignalLostState, action: GameAction, now: number): SignalLostState {
  if (!state.started || state.phase !== 'night') return state;
  const actor = findPlayer(state, action.playerId);
  if (!actor || !actor.alive || actor.role !== 'compromised') return state;
  const targetId = (action.payload as { targetId?: unknown } | undefined)?.targetId;
  if (typeof targetId !== 'string') return state;
  const target = findPlayer(state, targetId);
  // Compromised may only cut off Crew-side players (Crew or Medic), never themselves.
  if (!target || !target.alive || target.role === 'compromised') return state;
  if (state.night.picks[actor.id] === targetId) return state;

  const next: SignalLostState = {
    ...state,
    night: {
      ...state.night,
      picks: { ...state.night.picks, [actor.id]: targetId },
    },
  };
  return shouldResolveNightEarly(next) ? resolveNight(next, now) : next;
}

function protectTarget(state: SignalLostState, action: GameAction, now: number): SignalLostState {
  if (!state.started || state.phase !== 'night') return state;
  const actor = findPlayer(state, action.playerId);
  if (!actor || !actor.alive || actor.role !== 'medic') return state;
  const targetId = (action.payload as { targetId?: unknown } | undefined)?.targetId;
  if (typeof targetId !== 'string') return state;
  const target = findPlayer(state, targetId);
  if (!target || !target.alive) return state;
  if (state.night.protect === targetId) return state;

  const next: SignalLostState = {
    ...state,
    night: { ...state.night, protect: targetId },
  };
  return shouldResolveNightEarly(next) ? resolveNight(next, now) : next;
}

function castVote(state: SignalLostState, action: GameAction, now: number): SignalLostState {
  if (!state.started || state.phase !== 'vote') return state;
  const voter = findPlayer(state, action.playerId);
  if (!voter || !voter.alive) return state;
  if (state.day?.cutOffId === voter.id) return state;
  const targetId = (action.payload as { targetId?: unknown } | undefined)?.targetId;
  if (typeof targetId !== 'string' || targetId === voter.id) return state;
  const target = findPlayer(state, targetId);
  if (!target || !target.alive) return state;
  if (state.votes[voter.id] === targetId) return state;

  const next: SignalLostState = {
    ...state,
    votes: { ...state.votes, [voter.id]: targetId },
  };
  const voters = eligibleVoters(next);
  const allVoted = voters.length > 0 && voters.every((v) => Boolean(next.votes[v.id]));
  return allVoted ? resolveVote(next, now) : next;
}

export function reduceSignalLost(
  state: SignalLostState,
  action: GameAction,
  _rng: () => number,
): SignalLostState {
  switch (action.type) {
    case 'BEGIN': {
      if (action.playerId !== SYSTEM_ID) return state;
      return begin(state, actionNow(action));
    }
    case 'TIMEOUT': {
      if (action.playerId !== SYSTEM_ID) return state;
      if (!state.started || state.phase === 'over' || state.deadline === null) return state;
      const now = actionNow(action);
      if (now < state.deadline) return state;
      if (state.phase === 'night') return resolveNight(state, now);
      if (state.phase === 'day') return startVote(state, now);
      if (state.phase === 'vote') return resolveVote(state, now);
      return state;
    }
    case 'PICK_TARGET':
      return pickTarget(state, action, actionNow(action, state.deadline ?? 0));
    case 'PROTECT':
      return protectTarget(state, action, actionNow(action, state.deadline ?? 0));
    case 'SKIP_DAY': {
      if (action.playerId !== HOST_ID) return state;
      if (!state.started || state.phase !== 'day') return state;
      return startVote(state, actionNow(action, state.deadline ?? 0));
    }
    case 'VOTE':
      return castVote(state, action, actionNow(action, state.deadline ?? 0));
    default:
      return state;
  }
}

export function createSignalLost(players: GamePlayer[], rng: () => number): SignalLostState {
  const compromised = compromisedCountFor(players.length);
  const shuffled = shuffle(players, rng);
  const roleById = new Map<string, SignalRole>();
  shuffled.forEach((p, index) => {
    if (index < compromised) roleById.set(p.id, 'compromised');
    else if (index === compromised) roleById.set(p.id, 'medic');
    else roleById.set(p.id, 'crew');
  });
  return {
    phase: 'night',
    started: false,
    round: 1,
    players: players.map((p) => ({
      id: p.id,
      name: p.name,
      role: roleById.get(p.id) ?? 'crew',
      alive: true,
    })),
    night: { picks: {}, protect: null },
    day: null,
    votes: {},
    lastVote: null,
    deadline: null,
    winner: null,
    detail: null,
  };
}

export function signalIsOver(state: SignalLostState, locale: LocaleCode = 'en'): GameOver | null {
  if (state.winner === null || !state.detail) return null;
  return { winner: state.winner, detail: localizedDetail(state, locale) ?? state.detail };
}

/* ------------------------------------------------------------------ */
/* Views                                                               */
/* ------------------------------------------------------------------ */

export interface SignalPublicPlayer {
  id: string;
  name: string;
  alive: boolean;
  cutOff: boolean;
  /** Only present for spectators (ejected players) and after the game is over. */
  role?: SignalRole;
}

export interface SignalNightView {
  canAct: boolean;
  /** Target selected by this player (cut target for Compromised, protect target for Medic). */
  yourPick: string | null;
  /** Crew only: localized reminder of which night roles are still choosing. */
  waitingOn: string | null;
  /** Compromised only: the other Compromised and their current picks. */
  teammates?: { id: string; name: string; alive: boolean; pick: string | null }[];
  /** Compromised only: ids of Compromised who have already picked. */
  picksSubmitted?: string[];
}

export interface SignalDayView {
  attemptedCutId: string | null;
  cutOffId: string | null;
  blocked: boolean;
  scattered: boolean;
}

export interface SignalVoteView {
  eligible: boolean;
  votedIds: string[];
  totalVoters: number;
  /** Eligible voters who have not cast a ballot yet. */
  remainingVoters: number;
  yourVote: string | null;
}

export interface SignalVoteResultView {
  ejectedId: string | null;
  ejectedName: string | null;
  role: SignalRole | null;
  tie: boolean;
  tally: { targetId: string; targetName: string; count: number }[];
}

export interface SignalPlayerView {
  game: 'signal-lost';
  phase: SignalPhase;
  started: boolean;
  round: number;
  you: {
    id: string;
    name: string;
    role: SignalRole;
    alive: boolean;
    cutOff: boolean;
  };
  spectator: boolean;
  rolesRevealed: boolean;
  players: SignalPublicPlayer[];
  night: SignalNightView | null;
  day: SignalDayView | null;
  vote: SignalVoteView | null;
  lastVote: SignalVoteResultView | null;
  winner: SignalTeam | null;
  detail: string | null;
}

function resultView(state: SignalLostState, locale: LocaleCode = 'en'): SignalVoteResultView | null {
  if (!state.lastVote) return null;
  const ejected = state.lastVote.ejectedId ? findPlayer(state, state.lastVote.ejectedId) : undefined;
  return {
    ejectedId: state.lastVote.ejectedId,
    ejectedName: ejected ? ejected.name : null,
    role: state.lastVote.role,
    tie: state.lastVote.tie,
    tally: state.lastVote.tally.map((tally) => ({
      targetId: tally.targetId,
      targetName: findPlayer(state, tally.targetId)?.name ?? t(locale, 'common.unknown'),
      count: tally.count,
    })),
  };
}

export function signalPlayerView(
  state: SignalLostState,
  playerId: string,
  locale: LocaleCode = 'en',
  options: GameViewOptions = {},
): SignalPlayerView {
  const me = findPlayer(state, playerId);
  const cutOffId = state.day?.cutOffId ?? null;
  const spectator = me ? !me.alive : true;
  // Direct engine callers keep the historical behaviour (ejected seats see roles);
  // the room passes its host toggle, which defaults to off.
  const revealToEjected = options.revealEjected ?? true;
  const rolesRevealed = state.phase === 'over' || (spectator && revealToEjected);

  const players: SignalPublicPlayer[] = state.players.map((p) => {
    const base: SignalPublicPlayer = {
      id: p.id,
      name: p.name,
      alive: p.alive,
      cutOff: p.alive && p.id === cutOffId,
    };
    if (rolesRevealed) base.role = p.role;
    return base;
  });

  let night: SignalNightView | null = null;
  if (state.started && state.phase === 'night') {
    const canAct = Boolean(me && me.alive && (me.role === 'compromised' || me.role === 'medic'));
    // Who a Crew member waits on is derived from the living roles only (never
    // from secret picks), so the Medic's protect stays hidden from everyone else.
    let waitingOn: string | null = null;
    if (me && me.alive && me.role === 'crew') {
      const saboteursAlive = aliveCompromised(state).length > 0;
      const medicAlive = Boolean(aliveMedic(state));
      if (saboteursAlive && medicAlive) waitingOn = t(locale, 'signalPlayer.waitingOnBoth');
      else if (saboteursAlive) waitingOn = t(locale, 'signalPlayer.waitingOnSaboteurs');
      else if (medicAlive) waitingOn = t(locale, 'signalPlayer.waitingOnMedic');
    }
    night = {
      canAct,
      yourPick:
        me && me.alive && me.role === 'compromised'
          ? (state.night.picks[me.id] ?? null)
          : me && me.alive && me.role === 'medic'
            ? state.night.protect
            : null,
      waitingOn,
    };
    if (me && me.alive && me.role === 'compromised') {
      night.teammates = state.players
        .filter((p) => p.role === 'compromised' && p.id !== me.id)
        .map((p) => ({
          id: p.id,
          name: p.name,
          alive: p.alive,
          pick: p.alive ? (state.night.picks[p.id] ?? null) : null,
        }));
      night.picksSubmitted = aliveCompromised(state)
        .filter((p) => Boolean(state.night.picks[p.id]))
        .map((p) => p.id);
    }
  }

  const day: SignalDayView | null = state.day
    ? {
        attemptedCutId: state.day.attemptedCutId,
        cutOffId: state.day.cutOffId,
        blocked: state.day.blocked,
        scattered: state.day.scattered,
      }
    : null;

  let vote: SignalVoteView | null = null;
  if (state.started && state.phase === 'vote') {
    const voters = eligibleVoters(state);
    const votedIds = voters.filter((v) => Boolean(state.votes[v.id])).map((v) => v.id);
    vote = {
      eligible: Boolean(me && me.alive && me.id !== cutOffId),
      votedIds,
      totalVoters: voters.length,
      remainingVoters: voters.length - votedIds.length,
      yourVote: me ? (state.votes[me.id] ?? null) : null,
    };
  }

  return {
    game: 'signal-lost',
    phase: state.phase,
    started: state.started,
    round: state.round,
    you: me
      ? { id: me.id, name: me.name, role: me.role, alive: me.alive, cutOff: Boolean(me.alive && me.id === cutOffId) }
      : { id: playerId, name: t(locale, 'common.unknown'), role: 'crew', alive: false, cutOff: false },
    spectator,
    rolesRevealed,
    players,
    night,
    day,
    vote,
    lastVote: state.phase === 'vote' ? null : resultView(state, locale),
    winner: state.winner,
    detail: localizedDetail(state, locale),
  };
}

export interface SignalHostPlayer {
  id: string;
  name: string;
  alive: boolean;
  cutOff: boolean;
  role?: SignalRole;
}

export interface SignalHostView {
  game: 'signal-lost';
  phase: SignalPhase;
  started: boolean;
  round: number;
  players: SignalHostPlayer[];
  compromisedTotal: number;
  day: {
    attemptedCutId: string | null;
    attemptedCutName: string | null;
    cutOffId: string | null;
    cutOffName: string | null;
    blocked: boolean;
    scattered: boolean;
  } | null;
  vote: {
    votedIds: string[];
    votedNames: string[];
    eligibleIds: string[];
    totalVoters: number;
    remainingVoters: number;
  } | null;
  lastVote: SignalVoteResultView | null;
  canSkip: boolean;
  winner: SignalTeam | null;
  detail: string | null;
  timings: { nightMs: number; dayMs: number; voteMs: number };
}

export function signalHostView(state: SignalLostState, locale: LocaleCode = 'en'): SignalHostView {
  const cutOffId = state.day?.cutOffId ?? null;
  const revealed = state.phase === 'over';
  const nameOf = (id: string | null): string | null =>
    id ? (findPlayer(state, id)?.name ?? null) : null;

  let vote: SignalHostView['vote'] = null;
  if (state.started && state.phase === 'vote') {
    const voters = eligibleVoters(state);
    const voted = voters.filter((v) => Boolean(state.votes[v.id]));
    vote = {
      votedIds: voted.map((v) => v.id),
      votedNames: voted.map((v) => v.name),
      eligibleIds: voters.map((v) => v.id),
      totalVoters: voters.length,
      remainingVoters: voters.length - voted.length,
    };
  }

  let day: SignalHostView['day'] = null;
  if (state.day) {
    day = {
      attemptedCutId: state.day.attemptedCutId,
      attemptedCutName: nameOf(state.day.attemptedCutId),
      cutOffId: state.day.cutOffId,
      cutOffName: nameOf(state.day.cutOffId),
      blocked: state.day.blocked,
      scattered: state.day.scattered,
    };
  }

  return {
    game: 'signal-lost',
    phase: state.phase,
    started: state.started,
    round: state.round,
    players: state.players.map((p) => {
      const entry: SignalHostPlayer = {
        id: p.id,
        name: p.name,
        alive: p.alive,
        cutOff: p.alive && p.id === cutOffId,
      };
      if (revealed) entry.role = p.role;
      return entry;
    }),
    compromisedTotal: state.players.filter((p) => p.role === 'compromised').length,
    day,
    vote,
    lastVote: state.phase === 'vote' ? null : resultView(state, locale),
    canSkip: state.started && state.phase === 'day',
    winner: state.winner,
    detail: localizedDetail(state, locale),
    timings: { nightMs: SIGNAL_NIGHT_MS, dayMs: SIGNAL_DAY_MS, voteMs: SIGNAL_VOTE_MS },
  };
}

/** Pure attribution of a team win to every player on the winning side. */
export function signalWinningPlayerIds(state: SignalLostState, outcome: GameOver): string[] {
  if (outcome.winner === 'crew') {
    return state.players.filter((p) => p.role !== 'compromised').map((p) => p.id);
  }
  if (outcome.winner === 'compromised') {
    return state.players.filter((p) => p.role === 'compromised').map((p) => p.id);
  }
  return [];
}

export { roleLabel };
