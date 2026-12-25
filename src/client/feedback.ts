import { useEffect, useRef } from 'react';
import type { BluffHostView, BluffPlayerView } from '../games/bluff';
import type { SignalHostView, SignalPlayerView } from '../games/signal-lost';
import { loadMuted, saveMuted } from './storage';

/**
 * Client-side sound and haptics. Engines stay pure: these cues are derived only
 * from view changes observed by the browser and synthesised with WebAudio.
 */

export type SoundCue = 'yourTurn' | 'phaseChange' | 'voteCounted' | 'roundResult' | 'gameWon';
export type HapticKind = 'yourTurn' | 'elimination';

export interface FeedbackSnapshot {
  /** Identity of the view/seat so trackers reset cleanly between games. */
  key: string;
  phase: string;
  yourTurn: boolean;
  voteCount: number;
  /** Non-null unique id whenever a round result is available. */
  roundResult: string | null;
  over: boolean;
  /** Non-null unique id when someone has just been cut off or ejected. */
  elimination: string | null;
}

export interface FeedbackOutput {
  cues: SoundCue[];
  haptics: HapticKind[];
}

export class FeedbackTracker {
  private previous: FeedbackSnapshot | null = null;

  observe(next: FeedbackSnapshot): FeedbackOutput {
    const prev = this.previous;
    this.previous = next;
    const out: FeedbackOutput = { cues: [], haptics: [] };
    if (!prev || prev.key !== next.key) {
      if (next.yourTurn) {
        out.cues.push('yourTurn');
        out.haptics.push('yourTurn');
      }
      return out;
    }
    const justEnded = next.over && !prev.over;
    const newRoundResult = next.roundResult !== null && next.roundResult !== prev.roundResult;
    if (next.over && !prev.over) out.cues.push('gameWon');
    // The final result is announced by the win cue, not twice.
    if (newRoundResult && !justEnded) out.cues.push('roundResult');
    if (next.voteCount > prev.voteCount) out.cues.push('voteCounted');
    if (next.phase !== prev.phase && !next.over && !newRoundResult) out.cues.push('phaseChange');
    if (next.yourTurn && !prev.yourTurn) {
      out.cues.push('yourTurn');
      out.haptics.push('yourTurn');
    }
    if (next.elimination !== null && next.elimination !== prev.elimination) {
      out.haptics.push('elimination');
    }
    return out;
  }
}

/* ------------------------------------------------------------------ */
/* Synthesised audio (no asset files, no network)                      */
/* ------------------------------------------------------------------ */

interface Tone {
  freq: number;
  offset: number;
  duration: number;
  type: OscillatorType;
  gain: number;
}

const CUE_TONES: Record<SoundCue, Tone[]> = {
  yourTurn: [
    { freq: 660, offset: 0, duration: 0.09, type: 'sine', gain: 0.045 },
    { freq: 880, offset: 0.09, duration: 0.12, type: 'sine', gain: 0.04 },
  ],
  phaseChange: [{ freq: 440, offset: 0, duration: 0.16, type: 'triangle', gain: 0.035 }],
  voteCounted: [{ freq: 560, offset: 0, duration: 0.06, type: 'sine', gain: 0.03 }],
  roundResult: [
    { freq: 587, offset: 0, duration: 0.1, type: 'sine', gain: 0.04 },
    { freq: 740, offset: 0.1, duration: 0.14, type: 'sine', gain: 0.04 },
  ],
  gameWon: [
    { freq: 523, offset: 0, duration: 0.11, type: 'sine', gain: 0.045 },
    { freq: 659, offset: 0.11, duration: 0.11, type: 'sine', gain: 0.045 },
    { freq: 784, offset: 0.22, duration: 0.2, type: 'sine', gain: 0.045 },
  ],
};

export interface AudioContextLike {
  currentTime: number;
  destination: unknown;
  createOscillator(): {
    type: OscillatorType;
    frequency: { value: number };
    connect(node: unknown): unknown;
    start(when?: number): void;
    stop(when?: number): void;
  };
  createGain(): {
    gain: {
      setValueAtTime(value: number, when: number): void;
      linearRampToValueAtTime(value: number, when: number): void;
      exponentialRampToValueAtTime(value: number, when: number): void;
    };
    connect(node: unknown): unknown;
  };
}

/** Schedules one cue's quiet tones directly on an AudioContext-like object. */
export function synthesizeCue(cue: SoundCue, ctx: AudioContextLike): void {
  const now = ctx.currentTime;
  for (const tone of CUE_TONES[cue]) {
    const oscillator = ctx.createOscillator();
    const gain = ctx.createGain();
    oscillator.type = tone.type;
    oscillator.frequency.value = tone.freq;
    const start = now + tone.offset;
    const end = start + tone.duration;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(tone.gain, start + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    oscillator.connect(gain);
    gain.connect(ctx.destination);
    oscillator.start(start);
    oscillator.stop(end + 0.02);
  }
}

let mutedState: boolean | null = null;
let sharedAudio: AudioContextLike | null = null;

export function isMuted(): boolean {
  if (mutedState === null) mutedState = loadMuted();
  return mutedState;
}

export function setMuted(muted: boolean): void {
  mutedState = muted;
  saveMuted(muted);
}

/** Test seam: drop cached mute/audio state between tests. */
export function resetFeedbackStateForTests(): void {
  mutedState = null;
  sharedAudio = null;
}

export function prefersReducedMotion(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  } catch {
    return false;
  }
}

function getAudioContext(): AudioContextLike | null {
  if (sharedAudio) return sharedAudio;
  if (typeof window === 'undefined') return null;
  const w = window as typeof window & { webkitAudioContext?: typeof AudioContext };
  const Ctor = window.AudioContext ?? w.webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedAudio = new Ctor() as unknown as AudioContextLike;
    return sharedAudio;
  } catch {
    return null;
  }
}

export function playCue(cue: SoundCue): boolean {
  if (isMuted()) return false;
  const ctx = getAudioContext();
  if (!ctx) return false;
  try {
    synthesizeCue(cue, ctx);
    return true;
  } catch {
    return false;
  }
}

const HAPTIC_PATTERNS: Record<HapticKind, number | number[]> = {
  yourTurn: 18,
  elimination: [35, 30, 35],
};

export function vibrateFor(kind: HapticKind): boolean {
  if (isMuted()) return false;
  if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return false;
  try {
    return navigator.vibrate(HAPTIC_PATTERNS[kind]);
  } catch {
    return false;
  }
}

export function emitFeedback(output: FeedbackOutput): void {
  if (isMuted()) return;
  for (const cue of output.cues) playCue(cue);
  for (const kind of output.haptics) vibrateFor(kind);
}

/* ------------------------------------------------------------------ */
/* Snapshot builders                                                   */
/* ------------------------------------------------------------------ */

export function signalPlayerFeedback(view: SignalPlayerView): FeedbackSnapshot {
  const yourTurn =
    view.phase === 'night'
      ? Boolean(view.night?.canAct && !view.night?.yourPick)
      : view.phase === 'vote'
        ? Boolean(view.vote?.eligible && !view.vote?.yourVote)
        : false;
  let elimination: string | null = null;
  if (view.day?.cutOffId) elimination = `cut:${view.round}:${view.day.cutOffId}`;
  else if (view.lastVote?.ejectedId) elimination = `eject:${view.round}:${view.lastVote.ejectedId}`;
  return {
    key: `signal-lost:${view.you.id}`,
    phase: view.phase,
    yourTurn,
    voteCount: view.vote?.votedIds.length ?? 0,
    roundResult: view.lastVote
      ? `vote:${view.round}:${view.lastVote.ejectedId ?? 'none'}:${view.lastVote.tie ? 'tie' : 'out'}`
      : null,
    over: view.phase === 'over',
    elimination,
  };
}

export function bluffPlayerFeedback(view: BluffPlayerView): FeedbackSnapshot {
  const yourTurn =
    view.phase === 'answering'
      ? view.canAnswer
      : view.phase === 'voting'
        ? Boolean(view.canVote && !view.yourVote)
        : false;
  let roundResult: string | null = null;
  if (view.reveal) {
    roundResult =
      view.phase === 'over'
        ? `over:${view.round}:${view.winnerId ?? 'none'}`
        : `reveal:${view.round}`;
  }
  return {
    key: `bluff:${view.you?.id ?? 'spectator'}`,
    phase: view.phase,
    yourTurn,
    voteCount: view.phase === 'voting' ? view.votedIds.length : 0,
    roundResult,
    over: view.phase === 'over',
    elimination: null,
  };
}

export function signalHostFeedback(view: SignalHostView): FeedbackSnapshot {
  let elimination: string | null = null;
  if (view.day?.cutOffId) elimination = `cut:${view.round}:${view.day.cutOffId}`;
  else if (view.lastVote?.ejectedId) elimination = `eject:${view.round}:${view.lastVote.ejectedId}`;
  return {
    key: 'host:signal-lost',
    phase: view.phase,
    yourTurn: false,
    voteCount: view.vote?.votedIds.length ?? 0,
    roundResult: view.lastVote
      ? `vote:${view.round}:${view.lastVote.ejectedId ?? 'none'}:${view.lastVote.tie ? 'tie' : 'out'}`
      : null,
    over: view.phase === 'over',
    elimination,
  };
}

export function bluffHostFeedback(view: BluffHostView): FeedbackSnapshot {
  let roundResult: string | null = null;
  if (view.reveal) {
    roundResult =
      view.phase === 'over'
        ? `over:${view.round}:${view.winnerId ?? 'none'}`
        : `reveal:${view.round}`;
  }
  return {
    key: 'host:bluff',
    phase: view.phase,
    yourTurn: false,
    voteCount: view.phase === 'voting' ? view.votedCount : 0,
    roundResult,
    over: view.phase === 'over',
    elimination: null,
  };
}

/** React hook: watches a primitive snapshot and plays cues/haptics on transitions. */
export function useFeedback(snapshot: FeedbackSnapshot | null): void {
  const tracker = useRef<FeedbackTracker | null>(null);
  if (!tracker.current) tracker.current = new FeedbackTracker();
  const signature = snapshot
    ? [
        snapshot.key,
        snapshot.phase,
        snapshot.yourTurn ? '1' : '0',
        snapshot.voteCount,
        snapshot.roundResult ?? '',
        snapshot.over ? '1' : '0',
        snapshot.elimination ?? '',
      ].join('|')
    : '';
  useEffect(() => {
    if (!snapshot) return;
    emitFeedback(tracker.current!.observe(snapshot));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);
}
