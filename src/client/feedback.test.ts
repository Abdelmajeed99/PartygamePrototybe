import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BluffHostView, BluffPlayerView } from '../games/bluff';
import type { SignalHostView, SignalPlayerView } from '../games/signal-lost';
import {
  FeedbackTracker,
  bluffHostFeedback,
  bluffPlayerFeedback,
  emitFeedback,
  isMuted,
  playCue,
  prefersReducedMotion,
  resetFeedbackStateForTests,
  setMuted,
  signalHostFeedback,
  signalPlayerFeedback,
  synthesizeCue,
  vibrateFor,
  type AudioContextLike,
  type FeedbackSnapshot,
  type SoundCue,
} from './feedback';
import { loadMuted, saveMuted } from './storage';

const MUTED_KEY = 'party-platform:muted';

class FakeOscillator {
  type: OscillatorType = 'sine';
  frequency = { value: 0 };
  started: number[] = [];
  stopped: number[] = [];
  connect(_node: unknown): unknown {
    return _node;
  }
  start(when?: number): void {
    this.started.push(when ?? 0);
  }
  stop(when?: number): void {
    this.stopped.push(when ?? 0);
  }
}

class FakeGain {
  setValues: number[] = [];
  peak: number | null = null;
  gain = {
    setValueAtTime: (value: number, _when: number) => {
      this.setValues.push(value);
    },
    linearRampToValueAtTime: (value: number, _when: number) => {
      if (this.peak === null || value > this.peak) this.peak = value;
    },
    exponentialRampToValueAtTime: (_value: number, _when: number) => {},
  };
  connect(_node: unknown): unknown {
    return _node;
  }
}

class FakeAudioContext {
  currentTime = 10;
  destination = {};
  oscillators: FakeOscillator[] = [];
  gains: FakeGain[] = [];
  createOscillator(): FakeOscillator {
    const osc = new FakeOscillator();
    this.oscillators.push(osc);
    return osc;
  }
  createGain(): FakeGain {
    const gain = new FakeGain();
    this.gains.push(gain);
    return gain;
  }
}

function makeStorage() {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, String(value));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear(),
  };
}

let storage: ReturnType<typeof makeStorage>;
let contexts: FakeAudioContext[];
let vibrate: ReturnType<typeof vi.fn>;
let reducedMotion: boolean;

function installWindow() {
  contexts = [];
  class TrackedAudioContext extends FakeAudioContext {
    constructor() {
      super();
      contexts.push(this);
    }
  }
  vi.stubGlobal('window', {
    localStorage: storage,
    AudioContext: TrackedAudioContext,
    matchMedia: (query: string) => ({
      matches: reducedMotion && query.includes('prefers-reduced-motion'),
    }),
  });
  vibrate = vi.fn(() => true);
  vi.stubGlobal('navigator', { vibrate });
}

beforeEach(() => {
  storage = makeStorage();
  reducedMotion = false;
  installWindow();
  resetFeedbackStateForTests();
});

afterEach(() => {
  resetFeedbackStateForTests();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function base(partial: Partial<FeedbackSnapshot> = {}): FeedbackSnapshot {
  return {
    key: 'test',
    phase: 'phase-a',
    yourTurn: false,
    voteCount: 0,
    roundResult: null,
    over: false,
    elimination: null,
    ...partial,
  };
}

describe('FeedbackTracker — transition cues', () => {
  it('treats the first observation as a baseline, except an active your-turn prompt', () => {
    const tracker = new FeedbackTracker();
    expect(tracker.observe(base())).toEqual({ cues: [], haptics: [] });
    const other = new FeedbackTracker();
    expect(other.observe(base({ yourTurn: true }))).toEqual({
      cues: ['yourTurn'],
      haptics: ['yourTurn'],
    });
  });

  it('emits yourTurn (sound + haptic) when it becomes your turn to act', () => {
    const tracker = new FeedbackTracker();
    tracker.observe(base());
    expect(tracker.observe(base({ yourTurn: false }))).toEqual({ cues: [], haptics: [] });
    expect(tracker.observe(base({ yourTurn: true }))).toEqual({
      cues: ['yourTurn'],
      haptics: ['yourTurn'],
    });
    // Still your turn, nothing new.
    expect(tracker.observe(base({ yourTurn: true, voteCount: 0 }))).toEqual({
      cues: [],
      haptics: [],
    });
  });

  it('emits phaseChange on a phase transition and voteCounted when a ballot lands', () => {
    const tracker = new FeedbackTracker();
    tracker.observe(base({ phase: 'vote', voteCount: 0 }));
    expect(tracker.observe(base({ phase: 'vote', voteCount: 1 }))).toEqual({
      cues: ['voteCounted'],
      haptics: [],
    });
    expect(tracker.observe(base({ phase: 'day', voteCount: 1 }))).toEqual({
      cues: ['phaseChange'],
      haptics: [],
    });
  });

  it('plays roundResult instead of phaseChange when a round result appears', () => {
    const tracker = new FeedbackTracker();
    tracker.observe(base({ phase: 'voting', roundResult: null }));
    expect(
      tracker.observe(base({ phase: 'reveal', roundResult: 'reveal:1' })),
    ).toEqual({ cues: ['roundResult'], haptics: [] });
    // Re-observing the same result is quiet.
    expect(tracker.observe(base({ phase: 'reveal', roundResult: 'reveal:1' }))).toEqual({
      cues: [],
      haptics: [],
    });
  });

  it('plays only gameWon when the game ends, even if the round result changed too', () => {
    const tracker = new FeedbackTracker();
    tracker.observe(base({ phase: 'vote', roundResult: null }));
    expect(
      tracker.observe(base({ phase: 'over', roundResult: 'over:3:p1', over: true })),
    ).toEqual({ cues: ['gameWon'], haptics: [] });
  });

  it('emits an elimination haptic once per new eliminated id', () => {
    const tracker = new FeedbackTracker();
    tracker.observe(base({ phase: 'day' }));
    expect(tracker.observe(base({ phase: 'day', elimination: 'cut:1:p2' }))).toEqual({
      cues: [],
      haptics: ['elimination'],
    });
    expect(tracker.observe(base({ phase: 'vote', elimination: 'cut:1:p2' }))).toEqual({
      cues: ['phaseChange'],
      haptics: [],
    });
  });

  it('resets cleanly when the seat/game key changes', () => {
    const tracker = new FeedbackTracker();
    tracker.observe(base({ phase: 'over', over: true, roundResult: 'over:1:p1' }));
    expect(tracker.observe(base({ key: 'other', phase: 'night' }))).toEqual({
      cues: [],
      haptics: [],
    });
    expect(tracker.observe(base({ key: 'other', phase: 'night', yourTurn: true }))).toEqual({
      cues: ['yourTurn'],
      haptics: ['yourTurn'],
    });
  });
});

describe('Synthesised WebAudio cues', () => {
  it('plays every cue with quiet tones and distinct pitch shapes', () => {
    const pitches = new Map<SoundCue, number[]>();
    const counts: Record<SoundCue, number> = {
      yourTurn: 2,
      phaseChange: 1,
      voteCounted: 1,
      roundResult: 2,
      gameWon: 3,
    };
    for (const cue of Object.keys(counts) as SoundCue[]) {
      const ctx = new FakeAudioContext();
      synthesizeCue(cue, ctx as unknown as AudioContextLike);
      expect(ctx.oscillators).toHaveLength(counts[cue]);
      expect(ctx.gains).toHaveLength(counts[cue]);
      for (const gain of ctx.gains) {
        expect(gain.peak).not.toBeNull();
        expect(gain.peak!).toBeGreaterThan(0);
        expect(gain.peak!).toBeLessThan(0.06);
      }
      for (const [index, osc] of ctx.oscillators.entries()) {
        expect(osc.started).toHaveLength(1);
        expect(osc.stopped).toHaveLength(1);
        expect(osc.started[0]!).toBeGreaterThanOrEqual(ctx.currentTime);
        expect(osc.stopped[0]!).toBeGreaterThan(osc.started[0]!);
        // Tones within a cue start in order and do not overlap each other.
        if (index > 0) {
          const previous = ctx.oscillators[index - 1]!;
          expect(osc.started[0]!).toBeGreaterThan(previous.started[0]!);
        }
      }
      pitches.set(cue, ctx.oscillators.map((osc) => osc.frequency.value));
    }
    const shapes = [...pitches.values()].map((freqs) => freqs.join(','));
    expect(new Set(shapes).size).toBe(Object.keys(counts).length);
  });

  it('plays cues lazily through window.AudioContext and respects the mute toggle', () => {
    expect(isMuted()).toBe(false);
    expect(playCue('yourTurn')).toBe(true);
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.oscillators).toHaveLength(2);

    setMuted(true);
    expect(storage.map.get(MUTED_KEY)).toBe('1');
    expect(isMuted()).toBe(true);
    expect(playCue('gameWon')).toBe(false);
    expect(contexts[0]!.oscillators).toHaveLength(2); // nothing new scheduled

    // A fresh page load reads the saved preference.
    resetFeedbackStateForTests();
    expect(isMuted()).toBe(true);
    expect(playCue('phaseChange')).toBe(false);
    expect(contexts).toHaveLength(1); // muted: no second context created

    setMuted(false);
    expect(storage.map.get(MUTED_KEY)).toBe('0');
    expect(playCue('phaseChange')).toBe(true);
    expect(contexts).toHaveLength(2);
    expect(contexts[1]!.oscillators).toHaveLength(1);
  });

  it('defaults to sound on and persists through storage helpers', () => {
    expect(loadMuted()).toBe(false);
    saveMuted(true);
    expect(storage.map.get(MUTED_KEY)).toBe('1');
    resetFeedbackStateForTests();
    expect(loadMuted()).toBe(true);
    expect(isMuted()).toBe(true);
    saveMuted(false);
    expect(loadMuted()).toBe(false);
  });

  it('fails quietly when AudioContext or speech/haptics are unavailable', () => {
    vi.stubGlobal('window', { localStorage: storage });
    resetFeedbackStateForTests();
    expect(playCue('gameWon')).toBe(false);
    vi.stubGlobal('navigator', {});
    expect(vibrateFor('yourTurn')).toBe(false);
    expect(() => emitFeedback({ cues: ['yourTurn'], haptics: ['yourTurn'] })).not.toThrow();
  });
});

describe('Haptics', () => {
  it('vibrates on your turn and elimination with distinct patterns, muted with the toggle', () => {
    expect(vibrateFor('yourTurn')).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith(18);
    expect(vibrateFor('elimination')).toBe(true);
    expect(vibrate).toHaveBeenLastCalledWith([35, 30, 35]);

    vibrate.mockClear();
    setMuted(true);
    expect(vibrateFor('elimination')).toBe(false);
    expect(vibrate).not.toHaveBeenCalled();
    emitFeedback({ cues: ['gameWon'], haptics: ['elimination', 'yourTurn'] });
    expect(vibrate).not.toHaveBeenCalled();
    expect(contexts).toHaveLength(0);
  });

  it('emitFeedback plays the cues and haptics produced by the tracker', () => {
    emitFeedback({ cues: ['gameWon'], haptics: ['elimination'] });
    expect(contexts).toHaveLength(1);
    expect(contexts[0]!.oscillators).toHaveLength(3);
    expect(vibrate).toHaveBeenCalledTimes(1);
    expect(vibrate).toHaveBeenCalledWith([35, 30, 35]);
  });
});

describe('prefers-reduced-motion', () => {
  it('reports the media query result and survives missing matchMedia', () => {
    expect(prefersReducedMotion()).toBe(false);
    reducedMotion = true;
    expect(prefersReducedMotion()).toBe(true);
    vi.stubGlobal('window', {});
    expect(prefersReducedMotion()).toBe(false);
  });
});

describe('Snapshot builders', () => {
  it('maps a Signal Lost player view onto cues (your turn, votes, results, elimination)', () => {
    const crewNight = signalPlayerFeedback({
      phase: 'night',
      round: 1,
      you: { id: 'p1' },
      night: { canAct: false, yourPick: null },
      day: null,
      vote: null,
      lastVote: null,
    } as unknown as SignalPlayerView);
    expect(crewNight).toMatchObject({
      key: 'signal-lost:p1',
      phase: 'night',
      yourTurn: false,
      voteCount: 0,
      roundResult: null,
      over: false,
      elimination: null,
    });

    const compTurn = signalPlayerFeedback({
      phase: 'night',
      round: 1,
      you: { id: 'p2' },
      night: { canAct: true, yourPick: null },
      day: null,
      vote: null,
      lastVote: null,
    } as unknown as SignalPlayerView);
    expect(compTurn.yourTurn).toBe(true);

    const compPicked = signalPlayerFeedback({
      phase: 'night',
      round: 1,
      you: { id: 'p2' },
      night: { canAct: true, yourPick: 'p3' },
      day: null,
      vote: null,
      lastVote: null,
    } as unknown as SignalPlayerView);
    expect(compPicked.yourTurn).toBe(false);

    const voting = signalPlayerFeedback({
      phase: 'vote',
      round: 2,
      you: { id: 'p1' },
      night: null,
      day: null,
      vote: { eligible: true, votedIds: ['p2'], totalVoters: 4, remainingVoters: 3, yourVote: null },
      lastVote: null,
    } as unknown as SignalPlayerView);
    expect(voting).toMatchObject({ yourTurn: true, voteCount: 1 });

    const voted = signalPlayerFeedback({
      phase: 'vote',
      round: 2,
      you: { id: 'p1' },
      night: null,
      day: null,
      vote: { eligible: true, votedIds: ['p2', 'p1'], totalVoters: 4, remainingVoters: 2, yourVote: 'p4' },
      lastVote: null,
    } as unknown as SignalPlayerView);
    expect(voted.yourTurn).toBe(false);

    const dayCut = signalPlayerFeedback({
      phase: 'day',
      round: 1,
      you: { id: 'p1' },
      night: null,
      day: { cutOffId: 'p5' },
      vote: null,
      lastVote: null,
    } as unknown as SignalPlayerView);
    expect(dayCut.elimination).toBe('cut:1:p5');

    const afterEject = signalPlayerFeedback({
      phase: 'night',
      round: 3,
      you: { id: 'p1' },
      night: null,
      day: null,
      vote: null,
      lastVote: { ejectedId: 'p4' },
    } as unknown as SignalPlayerView);
    expect(afterEject.elimination).toBe('eject:3:p4');
    expect(afterEject.roundResult).toBe('vote:3:p4:out');

    const tie = signalPlayerFeedback({
      phase: 'day',
      round: 3,
      you: { id: 'p1' },
      night: null,
      day: null,
      vote: null,
      lastVote: { ejectedId: null, tie: true },
    } as unknown as SignalPlayerView);
    expect(tie.elimination).toBeNull();
    expect(tie.roundResult).toBe('vote:3:none:tie');

    const over = signalPlayerFeedback({
      phase: 'over',
      round: 4,
      you: { id: 'p1' },
      night: null,
      day: null,
      vote: null,
      lastVote: null,
    } as unknown as SignalPlayerView);
    expect(over.over).toBe(true);
    expect(over.roundResult).toBeNull();
  });

  it('maps Signal Lost host and Bluff views onto the same snapshot shape', () => {
    const hostVote = signalHostFeedback({
      phase: 'vote',
      round: 2,
      vote: { votedIds: ['p1', 'p2'] },
      day: null,
      lastVote: null,
    } as unknown as SignalHostView);
    expect(hostVote).toMatchObject({ key: 'host:signal-lost', voteCount: 2, yourTurn: false });

    const hostDay = signalHostFeedback({
      phase: 'day',
      round: 3,
      vote: null,
      day: { cutOffId: 'p4' },
      lastVote: null,
    } as unknown as SignalHostView);
    expect(hostDay.elimination).toBe('cut:3:p4');

    const readerAnswering = bluffPlayerFeedback({
      phase: 'answering',
      round: 1,
      you: { id: 'p1' },
      canAnswer: false,
      canVote: false,
      votedIds: [],
      reveal: null,
      winnerId: null,
    } as unknown as BluffPlayerView);
    expect(readerAnswering).toMatchObject({ key: 'bluff:p1', yourTurn: false, voteCount: 0 });

    const answerer = bluffPlayerFeedback({
      phase: 'answering',
      round: 1,
      you: { id: 'p2' },
      canAnswer: true,
      canVote: false,
      votedIds: [],
      reveal: null,
      winnerId: null,
    } as unknown as BluffPlayerView);
    expect(answerer.yourTurn).toBe(true);

    const voting = bluffPlayerFeedback({
      phase: 'voting',
      round: 1,
      you: { id: 'p2' },
      canAnswer: false,
      canVote: true,
      votedIds: ['p2'],
      yourVote: null,
      reveal: null,
      winnerId: null,
    } as unknown as BluffPlayerView);
    expect(voting).toMatchObject({ yourTurn: true, voteCount: 1 });

    const readerReveal = bluffPlayerFeedback({
      phase: 'reveal',
      round: 1,
      you: { id: 'p1' },
      canAnswer: false,
      canVote: false,
      votedIds: [],
      reveal: { options: [] },
      winnerId: null,
    } as unknown as BluffPlayerView);
    expect(readerReveal.roundResult).toBe('reveal:1');

    const over = bluffPlayerFeedback({
      phase: 'over',
      round: 4,
      you: { id: 'p1' },
      canAnswer: false,
      canVote: false,
      votedIds: [],
      reveal: { options: [] },
      winnerId: 'p2',
    } as unknown as BluffPlayerView);
    expect(over).toMatchObject({ over: true, roundResult: 'over:4:p2' });

    const host = bluffHostFeedback({
      phase: 'voting',
      round: 1,
      votedCount: 2,
      reveal: null,
      winnerId: null,
    } as unknown as BluffHostView);
    expect(host).toMatchObject({ key: 'host:bluff', voteCount: 2, yourTurn: false });

    const hostReveal = bluffHostFeedback({
      phase: 'reveal',
      round: 2,
      votedCount: 0,
      reveal: { options: [] },
      winnerId: null,
    } as unknown as BluffHostView);
    expect(hostReveal.roundResult).toBe('reveal:2');
  });
});
